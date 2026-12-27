using System.Text;
using Inventory.Application.Abstractions;
using Inventory.Application.Authorization;
using Inventory.Application.Catalog;
using Inventory.Application.Features;
using Inventory.Domain.Authorization;
using Inventory.Domain.Catalog;
using Inventory.Domain.Features;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared;
using Inventory.Shared.Results;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Catalog;

/// <summary>
/// Product import from CSV (docs/design/07, Phase 2). Every row is validated first with the same rules as the product
/// form; only a file without errors is saved, in one transaction. Missing categories and subcategories are created;
/// units must already exist. Columns left out of the file keep their current values when updating.
/// </summary>
internal sealed class ProductImportService(
    InventoryDbContext db,
    IPermissionService permissions,
    IFeatureGate features,
    IAuditTrail audit,
    IClock clock) : IProductImportService
{
    private const int MaxReportedErrors = 200;

    public async Task<Result<ImportResult>> ImportAsync(byte[] csv, bool dryRun, bool updateExisting, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(csv);
        IReadOnlyList<CsvRecord> records;
        try
        {
            records = CsvParser.Parse(new UTF8Encoding(false, throwOnInvalidBytes: true).GetString(csv));
        }
        catch (Exception ex) when (ex is FormatException or DecoderFallbackException)
        {
            return Error.Validation(ex is DecoderFallbackException ? "Save the file as CSV UTF-8 and upload it again." : ex.Message);
        }

        if (records.Count < 2)
        {
            return Error.Validation("The file has no product rows. Start from the template.");
        }

        if (records.Count - 1 > ProductCsv.MaxRows)
        {
            return Error.Validation($"A file can have at most {ProductCsv.MaxRows:N0} products. Split it into smaller files.");
        }

        var header = ReadHeader(records[0], out var headerErrors);
        if (headerErrors.Count > 0)
        {
            return new ImportResult(records.Count - 1, 0, 0, 0, headerErrors, Committed: false);
        }

        var rows = records.Skip(1).Select(r => new Row(r, header)).ToList();
        var access = await CheckColumnsAsync(rows, cancellationToken).ConfigureAwait(false);
        if (access.IsFailure)
        {
            return access.Error!;
        }

        var plan = await PlanAsync(rows, updateExisting, cancellationToken).ConfigureAwait(false);
        var errors = plan.Errors.Take(MaxReportedErrors).ToList();
        if (plan.Errors.Count > 0 || dryRun)
        {
            return new ImportResult(rows.Count, plan.Creates.Count, plan.Updates.Count, plan.NewCategories.Count, errors, Committed: false);
        }

        foreach (var category in plan.NewCategories)
        {
            db.Categories.Add(category);
        }

        foreach (var product in plan.Creates)
        {
            db.Products.Add(product);
        }

        audit.Record(AuditActions.ProductsImported, "product_import", null, newValues: new
        {
            Rows = rows.Count,
            Created = plan.Creates.Count,
            Updated = plan.Updates.Count,
            CategoriesCreated = plan.NewCategories.Count,
        });

        try
        {
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (DbUpdateException ex) when (ex.IsUniqueViolation("ux_products_sku") || ex.IsUniqueViolation("ux_product_barcodes_code") || ex.IsUniqueViolation("ux_categories_name"))
        {
            return Error.Conflict(ErrorCodes.Conflict, "Someone added products or categories while you were importing. Upload the file again.");
        }
        catch (DbUpdateConcurrencyException)
        {
            return Error.Conflict(ErrorCodes.ConcurrentEdit, "Some products changed while you were importing. Upload the file again.");
        }

        return new ImportResult(rows.Count, plan.Creates.Count, plan.Updates.Count, plan.NewCategories.Count, [], Committed: true);
    }

    private static Dictionary<string, int> ReadHeader(CsvRecord record, out List<ImportRowError> errors)
    {
        errors = [];
        var known = ProductCsv.Columns.ToDictionary(ProductCsv.NormalizeHeader, c => c, StringComparer.Ordinal);
        var header = new Dictionary<string, int>(StringComparer.Ordinal);
        for (var i = 0; i < record.Fields.Count; i++)
        {
            var raw = record.Fields[i].Trim();
            if (raw.Length == 0)
            {
                continue;
            }

            if (!known.TryGetValue(ProductCsv.NormalizeHeader(raw), out var column))
            {
                errors.Add(new ImportRowError(record.Line, raw, $"Unknown column \"{raw}\". Use the column names from the template."));
            }
            else if (!header.TryAdd(column, i))
            {
                errors.Add(new ImportRowError(record.Line, raw, $"The column \"{raw}\" appears twice."));
            }
        }

        // New products need name, unit and selling_price; a file that only updates existing products may carry just sku and
        // the columns it changes. Missing values are reported per row.
        if (!header.ContainsKey("sku") && !header.ContainsKey("name"))
        {
            errors.Add(new ImportRowError(record.Line, "name", "The file needs a sku or a name column."));
        }

        return header;
    }

    private async Task<Result> CheckColumnsAsync(List<Row> rows, CancellationToken cancellationToken)
    {
        if (rows.Any(r => r.Has("purchase_price") && r.Text("purchase_price").Length > 0))
        {
            var allowed = await permissions.EnsureAsync(PermissionCodes.ProductsCostView, cancellationToken).ConfigureAwait(false);
            if (allowed.IsFailure)
            {
                return allowed;
            }
        }

        if (rows.Any(r => r.Has("barcode") && r.Text("barcode").Length > 0))
        {
            var enabled = await features.EnsureAsync(FeatureCodes.Barcode, cancellationToken).ConfigureAwait(false);
            if (enabled.IsFailure)
            {
                return enabled;
            }

            return await permissions.EnsureAsync(PermissionCodes.BarcodesManage, cancellationToken).ConfigureAwait(false);
        }

        return Result.Success();
    }

    private sealed record Plan(List<ImportRowError> Errors, List<Product> Creates, List<Product> Updates, List<Category> NewCategories);

    private async Task<Plan> PlanAsync(List<Row> rows, bool updateExisting, CancellationToken ct)
    {
        var plan = new Plan([], [], [], []);
        var now = clock.UtcNow;
        var units = await db.Units.AsNoTracking().Where(u => u.IsActive).ToDictionaryAsync(u => u.Code, u => u.Id, StringComparer.OrdinalIgnoreCase, ct).ConfigureAwait(false);
        var categories = await db.Categories.ToListAsync(ct).ConfigureAwait(false);
        var skus = rows.Select(r => Sku.Normalize(r.Text("sku"))).Where(s => s is not null).Select(s => s!).Distinct().ToList();
        var existing = await db.Products.Include(p => p.Barcodes).Include(p => p.Units).AsSplitQuery()
            .Where(p => skus.Contains(p.Sku)).ToDictionaryAsync(p => p.Sku, StringComparer.Ordinal, ct).ConfigureAwait(false);
        var codes = rows.Select(r => r.Text("barcode")).Where(c => c.Length > 0).Distinct(StringComparer.Ordinal).ToList();
        var barcodeOwners = await db.ProductBarcodes.AsNoTracking().Where(b => codes.Contains(b.Code))
            .Join(db.Products, b => b.ProductId, p => p.Id, (b, p) => new { b.Code, p.Sku })
            .ToDictionaryAsync(x => x.Code, x => x.Sku, StringComparer.Ordinal, ct).ConfigureAwait(false);
        var usedSkus = new HashSet<string>(StringComparer.Ordinal);
        var usedBarcodes = new Dictionary<string, int>(StringComparer.Ordinal);
        var nextNumber = await db.Products.CountAsync(ct).ConfigureAwait(false) + 1;

        foreach (var row in rows)
        {
            var errors = new FieldErrors();
            var sku = row.Text("sku");
            var normalizedSku = sku.Length == 0 ? null : Sku.Normalize(sku);
            errors.AddIf(sku.Length > 0 && normalizedSku is null, "sku", "A SKU is up to 50 letters, digits and - _ . / characters.");
            if (normalizedSku is not null && !usedSkus.Add(normalizedSku))
            {
                errors.Add("sku", $"The SKU {normalizedSku} is in the file twice.");
            }

            var current = normalizedSku is not null ? existing.GetValueOrDefault(normalizedSku) : null;
            if (current is not null && !updateExisting)
            {
                errors.Add("sku", $"A product with SKU {normalizedSku} already exists. Tick \"update existing products\" to change it.");
            }

            var details = ReadDetails(row, current, units, errors, out var status);
            var categoryId = ResolveCategory(row, current, categories, plan.NewCategories, errors, now);
            var barcode = row.Text("barcode");
            if (barcode.Length > 0)
            {
                if (BarcodeRules.Validate(barcode, BarcodeRules.Detect(barcode)) is { } problem)
                {
                    errors.Add("barcode", problem);
                }
                if (barcodeOwners.TryGetValue(barcode, out var owner) && owner != normalizedSku)
                {
                    errors.Add("barcode", $"{barcode} is already the barcode of {owner}.");
                }

                if (usedBarcodes.TryGetValue(barcode, out var line))
                {
                    errors.Add("barcode", $"{barcode} is also on line {line}.");
                }

                usedBarcodes.TryAdd(barcode, row.Line);
            }

            if (!errors.IsEmpty || details is null)
            {
                plan.Errors.AddRange(errors.All.Select(e => new ImportRowError(row.Line, e.Key, e.Value)));
                continue;
            }

            details = details with { CategoryId = categoryId };
            if (current is null)
            {
                while (normalizedSku is null)
                {
                    var candidate = Sku.Generated(nextNumber++);
                    if (!usedSkus.Contains(candidate) && !await db.Products.AnyAsync(p => p.Sku == candidate, ct).ConfigureAwait(false))
                    {
                        normalizedSku = candidate;
                        usedSkus.Add(candidate);
                    }
                }

                var product = Product.Create(normalizedSku, details, now);
                product.SetStatus(status ?? ProductStatus.Active);
                if (barcode.Length > 0)
                {
                    product.SetBarcodes([new ProductBarcodeInput(barcode, null, null, IsPrimary: true)], errors, now);
                }

                plan.Creates.Add(product);
            }
            else
            {
                current.Apply(details);
                if (status is { } newStatus)
                {
                    current.SetStatus(newStatus);
                }

                if (barcode.Length > 0 && current.Barcodes.All(b => b.Code != barcode))
                {
                    var unitOfPack = current.Units.ToDictionary(u => u.Id, u => u.UnitId);
                    var keep = current.Barcodes
                        .Select(b => new ProductBarcodeInput(b.Code, b.Symbology, b.ProductUnitId is { } pack ? unitOfPack[pack] : null, b.IsPrimary))
                        .ToList();
                    current.SetBarcodes([.. keep, new ProductBarcodeInput(barcode, null, null, IsPrimary: keep.Count == 0)], errors, now);
                }

                plan.Updates.Add(current);
            }

            plan.Errors.AddRange(errors.All.Select(e => new ImportRowError(row.Line, e.Key, e.Value)));
        }

        return plan;
    }

    /// <summary>Reads the product fields of a row; absent columns keep the current product's values on update.</summary>
    private static ProductDetails? ReadDetails(Row row, Product? current, Dictionary<string, Guid> units, FieldErrors errors, out ProductStatus? status)
    {
        status = null;
        if (row.Has("status") && row.Text("status").Length > 0)
        {
            status = CatalogNames.ParseStatus(row.Text("status"));
            errors.AddIf(status is null, "status", "Status is active, inactive or archived.");
        }

        Guid? baseUnit = current?.BaseUnitId;
        if (row.Has("unit"))
        {
            var code = row.Text("unit");
            baseUnit = units.TryGetValue(code, out var id) ? id : null;
            errors.AddIf(baseUnit is null, "unit", code.Length == 0 ? "Enter the unit, e.g. PCS." : $"There is no active unit {code}. Add it under Products → Units first.");
        }
        else if (current is null)
        {
            errors.Add("unit", "Enter the unit, e.g. PCS.");
        }

        var name = row.Has("name") ? row.Text("name") : current?.Name ?? string.Empty;
        var selling = Amount(row, "selling_price", current?.SellingPrice, errors);
        errors.AddIf(selling is null && current is null, "selling_price", "Enter the selling price.");
        var gst = Amount(row, "gst_rate", current?.GstRate, errors);
        var includesTax = Flag(row, "price_includes_tax", current?.PriceIncludesTax ?? true, errors);

        if (baseUnit is null || selling is null)
        {
            return null;
        }

        var details = new ProductDetails(
            Name: name,
            Description: row.Has("description") ? NullIfEmpty(row.Text("description")) : current?.Description,
            CategoryId: current?.CategoryId,
            BaseUnitId: baseUnit.Value,
            PurchasePrice: Amount(row, "purchase_price", current?.PurchasePrice, errors) ?? 0m,
            SellingPrice: selling.Value,
            MinSellingPrice: Amount(row, "min_selling_price", current?.MinSellingPrice, errors),
            Mrp: Amount(row, "mrp", current?.Mrp, errors),
            PriceIncludesTax: includesTax,
            GstRate: gst ?? 0m,
            HsnCode: row.Has("hsn_code") ? HsnCode.Normalize(row.Text("hsn_code")) : current?.HsnCode,
            MinStockLevel: Amount(row, "min_stock_level", current?.MinStockLevel, errors),
            MaxStockLevel: Amount(row, "max_stock_level", current?.MaxStockLevel, errors),
            TrackingMode: current?.TrackingMode ?? TrackingMode.None,
            TrackExpiry: current?.TrackExpiry ?? false,
            PriorityOrder: WholeNumber(row, "priority_order", current?.PriorityOrder, errors),
            Brand: row.Has("brand") ? NullIfEmpty(row.Text("brand")) : current?.Brand,
            Model: row.Has("model") ? NullIfEmpty(row.Text("model")) : current?.Model);

        var fieldErrors = new FieldErrors();
        ProductRules.Validate(details, fieldErrors);
        foreach (var (field, message) in fieldErrors.All)
        {
            errors.Add(ColumnOf(field), message);
        }

        return details;
    }

    /// <summary>Finds or plans the category named in the row. Returns the current category when the columns are absent.</summary>
    private static Guid? ResolveCategory(Row row, Product? current, List<Category> categories, List<Category> created, FieldErrors errors, DateTimeOffset now)
    {
        if (!row.Has("category") && !row.Has("subcategory"))
        {
            return current?.CategoryId;
        }

        var top = row.Text("category");
        var sub = row.Text("subcategory");
        if (top.Length == 0)
        {
            errors.AddIf(sub.Length > 0, "category", "Give the category of this subcategory.");
            return null;
        }

        var nameProblem = Category.ValidateName(top) ?? (sub.Length > 0 ? Category.ValidateName(sub) : null);
        if (nameProblem is not null)
        {
            errors.Add("category", nameProblem);
            return null;
        }

        var parent = Find(null, top) ?? Create(null, top);
        if (!parent.IsActive)
        {
            errors.Add("category", $"The category {parent.Name} is inactive.");
        }

        if (sub.Length == 0)
        {
            return parent.Id;
        }

        var child = Find(parent.Id, sub) ?? Create(parent, sub);
        errors.AddIf(!child.IsActive, "subcategory", $"The subcategory {child.Name} is inactive.");
        return child.Id;

        Category? Find(Guid? parentId, string name) =>
            categories.FirstOrDefault(c => c.ParentId == parentId && string.Equals(c.Name, name.Trim(), StringComparison.OrdinalIgnoreCase));

        Category Create(Category? parentCategory, string name)
        {
            var category = Category.Create(name, parentCategory, now);
            categories.Add(category);
            created.Add(category);
            return category;
        }
    }

    private static decimal? Amount(Row row, string column, decimal? currentValue, FieldErrors errors)
    {
        if (!row.Has(column))
        {
            return currentValue;
        }

        if (!ProductCsv.TryParseDecimal(row.Text(column), out var value))
        {
            errors.Add(column, $"\"{row.Text(column)}\" is not a number.");
            return currentValue;
        }

        return value;
    }

    /// <summary>A whole number; an empty cell clears it.</summary>
    private static int? WholeNumber(Row row, string column, int? currentValue, FieldErrors errors)
    {
        if (!row.Has(column))
        {
            return currentValue;
        }

        var text = row.Text(column);
        if (text.Length == 0)
        {
            return null;
        }

        if (!int.TryParse(text, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var value))
        {
            errors.Add(column, $"\"{text}\" is not a whole number.");
            return currentValue;
        }

        return value;
    }

    private static bool Flag(Row row, string column, bool currentValue, FieldErrors errors)
    {
        if (!row.Has(column))
        {
            return currentValue;
        }

        if (!ProductCsv.TryParseBool(row.Text(column), out var value))
        {
            errors.Add(column, "Use yes or no.");
        }

        return value ?? currentValue;
    }

    private static string ColumnOf(string field) => field switch
    {
        "purchasePrice" => "purchase_price",
        "sellingPrice" => "selling_price",
        "minSellingPrice" => "min_selling_price",
        "gstRate" => "gst_rate",
        "hsnCode" => "hsn_code",
        "minStockLevel" => "min_stock_level",
        "maxStockLevel" => "max_stock_level",
        "priorityOrder" => "priority_order",
        _ => field,
    };

    private static string? NullIfEmpty(string value) => value.Length == 0 ? null : value;

    /// <summary>A data row with access by column name.</summary>
    private sealed class Row(CsvRecord record, Dictionary<string, int> header)
    {
        public int Line => record.Line;

        public bool Has(string column) => header.ContainsKey(column);

        public string Text(string column) =>
            header.TryGetValue(column, out var index) && index < record.Fields.Count ? record.Fields[index].Trim() : string.Empty;
    }
}
