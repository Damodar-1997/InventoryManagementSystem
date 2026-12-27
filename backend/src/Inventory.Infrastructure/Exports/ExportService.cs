using System.Globalization;
using Inventory.Application.Abstractions;
using Inventory.Application.Authorization;
using Inventory.Application.Catalog;
using Inventory.Application.Exports;
using Inventory.Application.Features;
using Inventory.Application.Reports;
using Inventory.Application.Stock;
using Inventory.Domain.Authorization;
using Inventory.Domain.Features;
using Inventory.Infrastructure.Persistence;
using Inventory.Infrastructure.Stock;
using Inventory.Shared;
using Inventory.Shared.Results;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Exports;

/// <summary>
/// Downloads (Phase 7): reports as Excel, Word or PDF; the product and stock lists as Excel. Each export checks the
/// feature and permissions again (the endpoint gates check them too), reads through the same services as the screen —
/// so tenant isolation, warehouse access and the cost permission apply unchanged — and is written to the audit log.
/// </summary>
internal sealed class ExportService(
    InventoryDbContext db,
    IReportService reports,
    IProductService products,
    IStockQueryService stock,
    IPermissionService permissions,
    IFeatureGate features,
    WarehouseAccess warehouses,
    TenantTime time,
    ITenantContext context,
    IAuditTrail audit,
    IClock clock) : IExportService
{
    /// <summary>The most rows a full export holds (Excel's own limit is about a million).</summary>
    public const int MaxRows = 100_000;

    public async Task<Result<ExportFile>> ReportAsync(string code, ReportQuery query, string? format, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var kind = format?.Trim().ToLowerInvariant() ?? ExportFormats.Excel;
        if (!ExportFormats.All.Contains(kind))
        {
            return FieldErrors.For("format", "Choose Excel (xlsx), Word (docx) or PDF (pdf).");
        }

        var allowed = await EnsureAsync(FeatureCodes.AdvancedReports, [PermissionCodes.ReportsExport], cancellationToken).ConfigureAwait(false);
        if (allowed.IsFailure)
        {
            return allowed.Error!;
        }

        // The report checks its own features and permissions and limits rows to the user's warehouses.
        var run = await reports.RunAllAsync(code, query, cancellationToken).ConfigureAwait(false);
        if (run.IsFailure)
        {
            return run.Error!;
        }

        var report = run.Value;
        var details = new List<string>();
        if (report.Subject is { } subject)
        {
            details.Add(subject);
        }

        if (report.From is { } from && report.To is { } to)
        {
            details.Add(from == to ? ExportText.Date(from) : $"{ExportText.Date(from)} to {ExportText.Date(to)}");
        }

        if (report.Days is { } days)
        {
            details.Add($"Last {days} days");
        }

        details.AddRange(await FilterTextAsync(query.WarehouseId, query.CategoryId, query.Q, cancellationToken).ConfigureAwait(false));

        var columns = report.Columns.Select(c => new ExportColumn(c.Label, c.Type)).ToList();
        var rows = report.Rows.Select(r => report.Columns.Select(c => r.TryGetValue(c.Key, out var v) ? v : null).ToArray()).ToList();
        var totals = report.Totals is { } t ? report.Columns.Select(c => t.TryGetValue(c.Key, out var v) ? v : null).ToArray() : null;
        var table = await TableAsync(
            report.Name, details, report.Summary.Select(f => new ExportFigure(f.Label, f.Value, f.Type)).ToList(), columns, rows, totals, report.Notes,
            cancellationToken).ConfigureAwait(false);

        var file = kind switch
        {
            ExportFormats.Word => new ExportFile(WordWriter.Write(table), "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ""),
            ExportFormats.Pdf => new ExportFile(PdfWriter.Write(table), "application/pdf", ""),
            _ => new ExportFile(ExcelWriter.Write(table), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ""),
        };
        await AuditAsync("report", new { Report = code, Format = kind, Rows = rows.Count }, cancellationToken).ConfigureAwait(false);
        return file with { FileName = FileName(code, table.GeneratedLocal, kind) };
    }

    public async Task<Result<ExportFile>> ProductsAsync(ProductListQuery query, string? scope, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var full = IsFull(scope);
        var allowed = await EnsureAsync(FeatureCodes.Products, [PermissionCodes.ProductsView, PermissionCodes.ProductsExport], cancellationToken).ConfigureAwait(false);
        if (allowed.IsFailure)
        {
            return allowed.Error!;
        }

        IReadOnlyList<ProductListItem> items;
        var details = new List<string>();
        var notes = new List<string>();
        if (full)
        {
            items = await products.ListAllAsync(new ProductListQuery(null, null, "all", null, null, null), MaxRows + 1, cancellationToken).ConfigureAwait(false);
            details.Add("Every product, including inactive and archived ones");
            items = Capped(items, notes);
        }
        else
        {
            var page = await products.ListAsync(query, cancellationToken).ConfigureAwait(false);
            items = page.Items;
            details.AddRange(await FilterTextAsync(null, query.CategoryId, query.Q, cancellationToken).ConfigureAwait(false));
            if (!string.IsNullOrWhiteSpace(query.Status))
            {
                details.Add($"Status: {Humanize(query.Status)}");
            }

            details.Add(PageText(page.Page, page.PageSize, items.Count, page.TotalCount));
        }

        ExportColumn[] columns =
        [
            new("SKU", ReportValueTypes.Text), new("Product", ReportValueTypes.Text), new("Category", ReportValueTypes.Text),
            new("Unit", ReportValueTypes.Text), new("Selling price", ReportValueTypes.Money), new("MRP", ReportValueTypes.Money),
            new("GST", ReportValueTypes.Percent), new("Barcode", ReportValueTypes.Text), new("Status", ReportValueTypes.Text),
        ];
        var rows = items.Select(p => new object?[]
        {
            p.Sku, p.Name, p.CategoryName, p.BaseUnitCode, p.SellingPrice, p.Mrp, p.GstRate, p.PrimaryBarcode, Humanize(p.Status),
        }).ToList();
        var table = await TableAsync(full ? "Products (full export)" : "Products", details, [], columns, rows, null, notes, cancellationToken).ConfigureAwait(false);
        var content = ExcelWriter.Write(table);
        await AuditAsync("products", new { Scope = full ? ExportScopes.All : ExportScopes.Page, Format = ExportFormats.Excel, Rows = rows.Count }, cancellationToken)
            .ConfigureAwait(false);
        return new ExportFile(content, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            FileName(full ? "products-full" : "products", table.GeneratedLocal, ExportFormats.Excel));
    }

    public async Task<Result<ExportFile>> StockAsync(StockListQuery query, string? scope, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var full = IsFull(scope);
        var allowed = await EnsureAsync(FeatureCodes.InventoryManagement, [PermissionCodes.InventoryView, PermissionCodes.InventoryExport], cancellationToken)
            .ConfigureAwait(false);
        if (allowed.IsFailure)
        {
            return allowed.Error!;
        }

        IReadOnlyList<StockRow> items;
        var details = new List<string>();
        var notes = new List<string>();
        if (full)
        {
            var all = await stock.ListAllAsync(new StockListQuery(null, null, null, null, null, null, null), MaxRows + 1, cancellationToken).ConfigureAwait(false);
            if (all.IsFailure)
            {
                return all.Error!;
            }

            items = Capped(all.Value, notes);
            details.Add("Every product (not archived), across all the warehouses you can see");
        }
        else
        {
            var page = await stock.ListAsync(query, cancellationToken).ConfigureAwait(false);
            if (page.IsFailure)
            {
                return page.Error!;
            }

            items = page.Value.Items;
            details.AddRange(await FilterTextAsync(query.WarehouseId, query.CategoryId, query.Q, cancellationToken).ConfigureAwait(false));
            if (query.WarehouseId is null)
            {
                details.Add("All the warehouses you can see");
            }

            if (!string.IsNullOrWhiteSpace(query.Level) && !string.Equals(query.Level, "all", StringComparison.OrdinalIgnoreCase))
            {
                details.Add($"Stock level: {Humanize(query.Level)}");
            }

            details.Add(PageText(page.Value.Page, page.Value.PageSize, items.Count, page.Value.TotalCount));
        }

        // Cost columns only for users who may see costs (the stock service already leaves them empty otherwise).
        var cost = await permissions.HasAsync(PermissionCodes.ProductsCostView, cancellationToken).ConfigureAwait(false);
        var columns = new List<ExportColumn>
        {
            new("SKU", ReportValueTypes.Text), new("Product", ReportValueTypes.Text), new("Category", ReportValueTypes.Text), new("Unit", ReportValueTypes.Text),
            new("On hand", ReportValueTypes.Quantity), new("Reserved", ReportValueTypes.Quantity), new("Available", ReportValueTypes.Quantity),
            new("Minimum", ReportValueTypes.Quantity), new("Level", ReportValueTypes.Text),
        };
        if (cost)
        {
            columns.Add(new("Average cost", ReportValueTypes.Money));
            columns.Add(new("Stock value", ReportValueTypes.Money));
        }

        var rows = items.Select(s =>
        {
            object?[] row = [s.Sku, s.Name, s.CategoryName, s.UnitCode, s.OnHand, s.Reserved, s.Available, s.MinStockLevel, Humanize(s.Level)];
            return cost ? [.. row, s.AverageCost, s.StockValue] : row;
        }).ToList();
        object?[]? totals = cost ? [.. Enumerable.Repeat<object?>(null, 10), items.Sum(s => s.StockValue ?? 0)] : null;
        var table = await TableAsync(full ? "Stock (full export)" : "Stock", details, [], columns, rows, totals, notes, cancellationToken).ConfigureAwait(false);
        var content = ExcelWriter.Write(table);
        await AuditAsync("stock", new { Scope = full ? ExportScopes.All : ExportScopes.Page, Format = ExportFormats.Excel, Rows = rows.Count }, cancellationToken)
            .ConfigureAwait(false);
        return new ExportFile(content, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            FileName(full ? "stock-full" : "stock", table.GeneratedLocal, ExportFormats.Excel));
    }

    // ---- helpers ------------------------------------------------------------------------------------------------

    private static bool IsFull(string? scope) => string.Equals(scope?.Trim(), ExportScopes.All, StringComparison.OrdinalIgnoreCase);

    public async Task<Result<ExportFile>> DashboardAsync(string? who, CancellationToken cancellationToken)
    {
        var allowed = await permissions.EnsureAsync(PermissionCodes.DashboardView, cancellationToken).ConfigureAwait(false);
        if (allowed.IsFailure)
        {
            return allowed.Error!;
        }

        // The dashboard service leaves out every card the business's features or the user's permissions do not allow.
        var view = await reports.DashboardAsync(who, cancellationToken).ConfigureAwait(false);
        var table = await TableAsync("Dashboard", [], [], [], [], null, [], cancellationToken).ConfigureAwait(false);
        var content = DashboardPdf.Write(view, table.BusinessName, table.GeneratedLocal, table.Zone);
        await AuditAsync("dashboard", new { Format = ExportFormats.Pdf }, cancellationToken).ConfigureAwait(false);
        return new ExportFile(content, "application/pdf", FileName("dashboard", table.GeneratedLocal, ExportFormats.Pdf));
    }

    private async Task<Result> EnsureAsync(string feature, string[] needed, CancellationToken ct)
    {
        var on = await features.EnsureAsync(feature, ct).ConfigureAwait(false);
        if (on.IsFailure)
        {
            return on;
        }

        foreach (var permission in needed)
        {
            var held = await permissions.EnsureAsync(permission, ct).ConfigureAwait(false);
            if (held.IsFailure)
            {
                return held;
            }
        }

        return Result.Success();
    }

    private async Task<ExportTable> TableAsync(
        string title, IReadOnlyList<string> details, IReadOnlyList<ExportFigure> summary, IReadOnlyList<ExportColumn> columns,
        IReadOnlyList<object?[]> rows, object?[]? totals, IReadOnlyList<string> notes, CancellationToken ct)
    {
        var tenantId = context.TenantId;
        var business = await db.TenantSet.AsNoTracking().Where(t => t.Id == tenantId).Select(t => t.DisplayName).FirstOrDefaultAsync(ct).ConfigureAwait(false);
        var zone = await time.ZoneAsync(ct).ConfigureAwait(false);
        return new ExportTable(business ?? "", title, details, summary, columns, rows, totals, notes, zone, TimeZoneInfo.ConvertTime(clock.UtcNow, zone).DateTime);
    }

    /// <summary>The filters in words: warehouse, category, search.</summary>
    private async Task<List<string>> FilterTextAsync(Guid? warehouseId, Guid? categoryId, string? search, CancellationToken ct)
    {
        var lines = new List<string>();
        if (warehouseId is { } id && await warehouses.FindAsync(id, ct).ConfigureAwait(false) is { } warehouse)
        {
            lines.Add($"Warehouse: {warehouse.BranchName} · {warehouse.Name}");
        }

        if (categoryId is { } category)
        {
            var name = await db.Categories.AsNoTracking().Where(c => c.Id == category).Select(c => c.Name).FirstOrDefaultAsync(ct).ConfigureAwait(false);
            if (name is not null)
            {
                lines.Add($"Category: {name}");
            }
        }

        if (!string.IsNullOrWhiteSpace(search))
        {
            lines.Add($"Search: {search.Trim()}");
        }

        return lines;
    }

    private static string PageText(int page, int pageSize, int count, long total)
    {
        var first = ((page - 1) * pageSize) + 1;
        return count == 0
            ? $"Page {page}: no rows (of {total})"
            : $"Page {page}: rows {first}–{first + count - 1} of {total}";
    }

    private static IReadOnlyList<T> Capped<T>(IReadOnlyList<T> items, List<string> notes)
    {
        if (items.Count <= MaxRows)
        {
            return items;
        }

        notes.Add($"Only the first {MaxRows.ToString("N0", CultureInfo.InvariantCulture)} rows are included.");
        return items.Take(MaxRows).ToList();
    }

    private static string Humanize(string? value) =>
        string.IsNullOrWhiteSpace(value) ? "" : char.ToUpperInvariant(value[0]) + value[1..].Replace('_', ' ');

    private static string FileName(string name, DateTime local, string extension)
    {
        var slug = new string(name.ToLowerInvariant().Select(ch => char.IsAsciiLetterOrDigit(ch) ? ch : '-').ToArray()).Trim('-');
        while (slug.Contains("--", StringComparison.Ordinal))
        {
            slug = slug.Replace("--", "-", StringComparison.Ordinal);
        }

        return $"{slug}-{local.ToString("yyyy-MM-dd-HHmm", CultureInfo.InvariantCulture)}.{extension}";
    }

    private async Task AuditAsync(string what, object details, CancellationToken ct)
    {
        audit.Record(AuditActions.DataExported, what, null, null, details);
        await db.SaveChangesAsync(ct).ConfigureAwait(false);
    }
}
