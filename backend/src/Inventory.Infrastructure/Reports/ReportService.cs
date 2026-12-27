using Inventory.Application.Abstractions;
using Inventory.Application.Authorization;
using Inventory.Application.Features;
using Inventory.Application.Reports;
using Inventory.Domain.Authorization;
using Inventory.Domain.Catalog;
using Inventory.Infrastructure.Catalog;
using Inventory.Infrastructure.Persistence;
using Inventory.Infrastructure.Stock;
using Inventory.Shared;
using Inventory.Shared.Results;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Reports;

/// <summary>
/// Read-only reports over the ledgers and documents (docs/design/07 §3.2). Each report checks the access its
/// <see cref="ReportDefinition"/> declares (the endpoint gate checks it too), counts only the warehouses and branches the
/// user may work in, and shows costs and profit only with products.cost.view. Tenant isolation comes from the
/// DbContext filters and row-level security, as everywhere else. Sales reports count everybody's bills only for users
/// with reports.all_users and sales.view; everybody else sees only the bills and receipts they made (<see cref="ReportWho"/>).
/// </summary>
internal sealed partial class ReportService(
    InventoryDbContext db,
    WarehouseAccess warehouses,
    IPermissionService permissions,
    IFeatureGate features,
    TenantTime time,
    ITenantContext context,
    IClock clock) : IReportService
{
    public const int DefaultPageSize = 100;
    public const int MaxPageSize = 1000;
    private const int MaxDays = 3660;

    private const string MineNote = "Only the bills and receipts you made yourself.";

    /// <summary>
    /// What a running report knows: its definition and filters, today, the warehouses in scope, whether costs show, and
    /// the one user whose bills it counts (null = everybody).
    /// </summary>
    private sealed record Run(
        ReportDefinition Definition, ReportQuery Query, DateOnly Today, IReadOnlyList<Guid> Scope, bool CanSeeCost, bool AllRows = false, Guid? OnlyUser = null);

    private sealed record ProductInfo(Guid Id, string Sku, string Name, string? Category, string Unit, decimal? MinStock, ProductStatus Status);

    public async Task<ReportCatalogView> CatalogAsync(CancellationToken cancellationToken)
    {
        var granted = await permissions.GetEffectiveAsync(cancellationToken).ConfigureAwait(false);
        var enabled = new Dictionary<string, bool>(StringComparer.Ordinal);
        foreach (var code in ReportCatalog.All.SelectMany(r => r.Features).Distinct(StringComparer.Ordinal))
        {
            enabled[code] = await features.IsEnabledAsync(code, cancellationToken).ConfigureAwait(false);
        }

        var reports = ReportCatalog.All
            .Where(r => r.Features.All(f => enabled[f]) && r.Permissions.All(granted.Contains) && (r.AnyPermissions is not { Count: > 0 } any || any.Any(granted.Contains)))
            .Select(r => new ReportInfo(r.Code, r.Name, r.Group, r.Description, r.Filters, r.DefaultDays))
            .ToList();
        var places = (await warehouses.ListAsync(cancellationToken).ConfigureAwait(false))
            .Select(w => new ReportOption(w.Id, $"{w.BranchName} · {w.Name}")).ToList();
        var categories = reports.Any(r => r.Filters.Contains(ReportFilters.Category))
            ? await db.Categories.AsNoTracking().Where(c => c.IsActive).OrderBy(c => c.Name).Select(c => new ReportOption(c.Id, c.Name))
                .ToListAsync(cancellationToken).ConfigureAwait(false)
            : [];
        return new ReportCatalogView(reports, places, categories, CanSeeEveryone(granted));
    }

    public Task<Result<ReportResult>> RunAsync(string code, ReportQuery query, CancellationToken cancellationToken) =>
        RunCoreAsync(code, query, allRows: false, cancellationToken);

    public Task<Result<ReportResult>> RunAllAsync(string code, ReportQuery query, CancellationToken cancellationToken) =>
        RunCoreAsync(code, query, allRows: true, cancellationToken);

    private async Task<Result<ReportResult>> RunCoreAsync(string code, ReportQuery query, bool allRows, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var definition = ReportCatalog.Find(code);
        if (definition is null)
        {
            return Error.NotFound("The report");
        }

        foreach (var feature in definition.Features)
        {
            var on = await features.EnsureAsync(feature, cancellationToken).ConfigureAwait(false);
            if (on.IsFailure)
            {
                return on.Error!;
            }
        }

        foreach (var permission in definition.Permissions)
        {
            var held = await permissions.EnsureAsync(permission, cancellationToken).ConfigureAwait(false);
            if (held.IsFailure)
            {
                return held.Error!;
            }
        }

        if (definition.AnyPermissions is { Count: > 0 } anyOf
            && !anyOf.Any((await permissions.GetEffectiveAsync(cancellationToken).ConfigureAwait(false)).Contains))
        {
            return (await permissions.EnsureAsync(anyOf[0], cancellationToken).ConfigureAwait(false)).Error!;
        }

        Guid? onlyUser = null;
        if (definition.Filters.Contains(ReportFilters.Who))
        {
            var who = await OnlyUserAsync(query.Who, cancellationToken).ConfigureAwait(false);
            if (who.IsFailure)
            {
                return who.Error!;
            }

            onlyUser = who.Value;
        }

        var warehouseId = definition.Filters.Contains(ReportFilters.Warehouse) ? query.WarehouseId : null;
        var scope = await warehouses.ScopeAsync(warehouseId, cancellationToken).ConfigureAwait(false);
        if (scope is null)
        {
            return FieldErrors.For("warehouseId", "This warehouse was not found.");
        }

        var run = new Run(
            definition,
            query,
            await time.TodayAsync(cancellationToken).ConfigureAwait(false),
            scope,
            await permissions.HasAsync(PermissionCodes.ProductsCostView, cancellationToken).ConfigureAwait(false),
            allRows,
            onlyUser);
        return definition.Code switch
        {
            ReportCodes.SalesDaily => await SalesByPeriodAsync(run, Period.Day, cancellationToken).ConfigureAwait(false),
            ReportCodes.SalesWeekly => await SalesByPeriodAsync(run, Period.Week, cancellationToken).ConfigureAwait(false),
            ReportCodes.SalesMonthly => await SalesByPeriodAsync(run, Period.Month, cancellationToken).ConfigureAwait(false),
            ReportCodes.SalesYearly => await SalesByPeriodAsync(run, Period.Year, cancellationToken).ConfigureAwait(false),
            ReportCodes.SalesByProduct => await SalesByProductAsync(run, cancellationToken).ConfigureAwait(false),
            ReportCodes.PaymentCollection => await PaymentCollectionAsync(run, cancellationToken).ConfigureAwait(false),
            ReportCodes.CustomerOutstanding => await CustomerOutstandingAsync(run, cancellationToken).ConfigureAwait(false),
            ReportCodes.CustomerLedger => await CustomerLedgerAsync(run, cancellationToken).ConfigureAwait(false),
            ReportCodes.StockAvailability => await StockAvailabilityAsync(run, lowOnly: false, cancellationToken).ConfigureAwait(false),
            ReportCodes.LowStock => await StockAvailabilityAsync(run, lowOnly: true, cancellationToken).ConfigureAwait(false),
            ReportCodes.StockMovement => await StockMovementAsync(run, cancellationToken).ConfigureAwait(false),
            ReportCodes.InventoryValuation => await InventoryValuationAsync(run, cancellationToken).ConfigureAwait(false),
            ReportCodes.FastMoving => await VelocityAsync(run, Velocity.Fast, cancellationToken).ConfigureAwait(false),
            ReportCodes.SlowMoving => await VelocityAsync(run, Velocity.Slow, cancellationToken).ConfigureAwait(false),
            ReportCodes.DeadStock => await VelocityAsync(run, Velocity.Dead, cancellationToken).ConfigureAwait(false),
            ReportCodes.GstSummary => await GstSummaryAsync(run, cancellationToken).ConfigureAwait(false),
            _ => Error.NotFound("The report"),
        };
    }

    // ---- Shared pieces ------------------------------------------------------------------------------------------------

    /// <summary>Everybody's sales need reports.all_users, and sales.view to see other people's bills at all.</summary>
    private static bool CanSeeEveryone(IReadOnlySet<string> granted) =>
        granted.Contains(PermissionCodes.ReportsAllUsers) && granted.Contains(PermissionCodes.SalesView);

    /// <summary>
    /// Whose bills to count: null (everybody) when the user may see everyone and did not ask for their own, else the
    /// user. Asking for everyone without the permission quietly gives the user's own, never an error or other people's.
    /// </summary>
    private async Task<Result<Guid?>> OnlyUserAsync(string? who, CancellationToken ct)
    {
        var asked = who?.Trim().ToLowerInvariant();
        if (asked is not (null or "" or ReportWho.Mine or ReportWho.Everyone))
        {
            return FieldErrors.For("who", "Choose mine or all.");
        }

        var everyone = CanSeeEveryone(await permissions.GetEffectiveAsync(ct).ConfigureAwait(false));
        return everyone && asked != ReportWho.Mine ? (Guid?)null : context.UserId ?? Guid.Empty;
    }

    /// <summary>The report's dates: the filter's, else the default start and today.</summary>
    private static Result<(DateOnly From, DateOnly To)> Range(Run run, DateOnly defaultFrom)
    {
        var to = run.Query.To ?? run.Today;
        var from = run.Query.From ?? (defaultFrom > to ? to : defaultFrom);
        if (from > to)
        {
            return FieldErrors.For("from", "The start date is after the end date.");
        }

        if (to.DayNumber - from.DayNumber > MaxDays)
        {
            return FieldErrors.For("from", "Choose a period of at most ten years.");
        }

        return (from, to);
    }

    /// <summary>One page of the rows, with totals and figures over all of them.</summary>
    private ReportResult Build(
        Run run, List<ReportColumn> columns, List<Dictionary<string, object?>> rows, Dictionary<string, object?>? totals = null,
        DateOnly? from = null, DateOnly? to = null, IReadOnlyList<ReportFigure>? summary = null, IReadOnlyList<string>? notes = null,
        string? subject = null, int? days = null)
    {
        var page = run.Query.Page is null or < 1 ? 1 : Math.Min(run.Query.Page.Value, 1_000_000);
        var size = run.Query.PageSize switch
        {
            null or < 1 => DefaultPageSize,
            > MaxPageSize => MaxPageSize,
            _ => run.Query.PageSize.Value,
        };
        if (run.AllRows)
        {
            page = 1;
            size = Math.Max(rows.Count, 1);
        }

        string? who = null;
        if (run.Definition.Filters.Contains(ReportFilters.Who))
        {
            who = run.OnlyUser is null ? ReportWho.Everyone : ReportWho.Mine;
            if (run.OnlyUser is not null)
            {
                notes = [MineNote, .. notes ?? []];
            }
        }

        var pageRows = rows.Skip((int)Math.Min((long)(page - 1) * size, int.MaxValue)).Take(size).Cast<IReadOnlyDictionary<string, object?>>().ToList();
        return new ReportResult(
            run.Definition.Code, run.Definition.Name, from, to, days, subject, columns, pageRows, totals, summary ?? [], notes ?? [], page, size, rows.Count, clock.UtcNow, who);
    }

    /// <summary>Products matching the category (with its sub-categories) and search filters.</summary>
    private async Task<IQueryable<Product>> FilteredProductsAsync(ReportQuery query, CancellationToken ct)
    {
        IQueryable<Product> products = db.Products.AsNoTracking();
        if (query.CategoryId is { } categoryId)
        {
            var ids = await db.Categories.AsNoTracking().Where(c => c.Id == categoryId || c.ParentId == categoryId).Select(c => c.Id)
                .ToListAsync(ct).ConfigureAwait(false);
            products = products.Where(p => p.CategoryId != null && ids.Contains(p.CategoryId.Value));
        }

        return await ProductSearch.ApplyAsync(db, products, query.Q, ct).ConfigureAwait(false);
    }

    private static bool HasProductFilter(ReportQuery query) => query.CategoryId is not null || !string.IsNullOrWhiteSpace(query.Q);

    private async Task<Dictionary<Guid, ProductInfo>> DescribeAsync(IQueryable<Product> products, CancellationToken ct) =>
        await products.Select(p => new ProductInfo(
                p.Id,
                p.Sku,
                p.Name,
                db.Categories.Where(c => c.Id == p.CategoryId).Select(c => c.Name).FirstOrDefault(),
                db.Units.Where(u => u.Id == p.BaseUnitId).Select(u => u.Code).First(),
                p.MinStockLevel,
                p.Status))
            .ToDictionaryAsync(p => p.Id, ct).ConfigureAwait(false);

    private static List<ReportColumn> ProductColumns() =>
    [
        new("product", "Product", ReportValueTypes.Text, "product"),
        new("sku", "SKU", ReportValueTypes.Text),
        new("category", "Category", ReportValueTypes.Text),
        new("unit", "Unit", ReportValueTypes.Text),
    ];

    private static Dictionary<string, object?> ProductRow(ProductInfo p) => new(StringComparer.Ordinal)
    {
        ["productId"] = p.Id,
        ["product"] = p.Name,
        ["sku"] = p.Sku,
        ["category"] = p.Category,
        ["unit"] = p.Unit,
    };

    /// <summary>A totals row: "Total" under <paramref name="labelKey"/> and the sum of each listed column.</summary>
    private static Dictionary<string, object?> Totals(List<Dictionary<string, object?>> rows, string labelKey, params string[] keys)
    {
        var totals = new Dictionary<string, object?>(StringComparer.Ordinal) { [labelKey] = "Total" };
        foreach (var key in keys)
        {
            totals[key] = rows.Sum(r => r.GetValueOrDefault(key) switch
            {
                decimal d => d,
                int i => i,
                long l => l,
                _ => 0m,
            });
        }

        return totals;
    }

    private static decimal Money(decimal value) => decimal.Round(value, 2, MidpointRounding.AwayFromZero);

    private static decimal Quantity(decimal value) => decimal.Round(value, 3, MidpointRounding.AwayFromZero);

    /// <summary>Gross margin on the taxable value, in percent.</summary>
    private static decimal? Margin(decimal profit, decimal taxable) =>
        taxable == 0 ? null : decimal.Round(profit / taxable * 100, 1, MidpointRounding.AwayFromZero);

    /// <summary>First day of the Indian financial year (1 April) that contains <paramref name="date"/>.</summary>
    private static DateOnly FiscalStart(DateOnly date) => new(date.Month >= 4 ? date.Year : date.Year - 1, 4, 1);

    /// <summary>The Monday of the week that contains <paramref name="date"/>.</summary>
    private static DateOnly WeekStart(DateOnly date) => date.AddDays(-(((int)date.DayOfWeek + 6) % 7));
}
