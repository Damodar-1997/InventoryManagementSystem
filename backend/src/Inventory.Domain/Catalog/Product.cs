using Inventory.Domain.Common;
using Inventory.Shared;
using Inventory.Shared.Results;

namespace Inventory.Domain.Catalog;

/// <summary>Active products can be sold and bought; inactive ones are hidden from billing; archived ones from lists too.</summary>
public enum ProductStatus
{
    Active,
    Inactive,
    Archived,
}

/// <summary>How stock of a product is counted. Serial numbers are reserved for a later release.</summary>
public enum TrackingMode
{
    None,
    Batch,
    Serial,
}

/// <summary>The editable fields of a product, already trimmed. <see cref="ProductRules.Validate"/> checks them.</summary>
public sealed record ProductDetails(
    string Name,
    string? Description,
    Guid? CategoryId,
    Guid BaseUnitId,
    decimal PurchasePrice,
    decimal SellingPrice,
    decimal? MinSellingPrice,
    decimal? Mrp,
    bool PriceIncludesTax,
    decimal GstRate,
    string? HsnCode,
    decimal? MinStockLevel,
    decimal? MaxStockLevel,
    TrackingMode TrackingMode,
    bool TrackExpiry,
    int? PriorityOrder = null,
    string? Brand = null,
    string? Model = null);

/// <summary>An alternate unit for a product, e.g. 1 BOX = 12 PCS (factor 12, in the product's base unit).</summary>
public sealed record ProductUnitInput(Guid UnitId, decimal ConversionFactor, decimal? SellingPrice, bool IsDefaultSale, bool IsDefaultPurchase);

/// <summary>A barcode for a product. <see cref="UnitId"/> set = the code is printed on that pack (a box barcode sells a box).</summary>
public sealed record ProductBarcodeInput(string Code, BarcodeSymbology? Symbology, Guid? UnitId, bool IsPrimary);

/// <summary>Field rules for products (docs/design/02, catalog.products). Field names match the API's camelCase.</summary>
public static class ProductRules
{
    public const int NameMaxLength = 200;
    public const int DescriptionMaxLength = 2000;

    /// <summary>Brand (e.g. Samsung) and model (e.g. Galaxy S24) are short free text.</summary>
    public const int BrandMaxLength = 100;

    public const int ModelMaxLength = 100;

    /// <summary>numeric(18,4): 14 digits before the decimal point.</summary>
    public const decimal MaxAmount = 99_999_999_999_999.9999m;

    public const decimal MaxConversionFactor = 1_000_000m;

    /// <summary>Priority order is a whole number from 0 to this; empty counts as 0, so products without one come first.</summary>
    public const int MaxPriorityOrder = 99_999;

    public static void Validate(ProductDetails details, FieldErrors errors)
    {
        ArgumentNullException.ThrowIfNull(details);
        ArgumentNullException.ThrowIfNull(errors);

        errors.AddIf(string.IsNullOrWhiteSpace(details.Name), "name", "Enter the product name.");
        errors.AddIf(details.Name.Length > NameMaxLength, "name", $"The name is at most {NameMaxLength} characters.");
        errors.AddIf(details.Brand?.Length > BrandMaxLength, "brand", $"The brand is at most {BrandMaxLength} characters.");
        errors.AddIf(details.Model?.Length > ModelMaxLength, "model", $"The model is at most {ModelMaxLength} characters.");
        errors.AddIf(details.Description?.Length > DescriptionMaxLength, "description", $"The description is at most {DescriptionMaxLength} characters.");

        Amount(errors, "purchasePrice", details.PurchasePrice);
        Amount(errors, "sellingPrice", details.SellingPrice);
        Amount(errors, "minSellingPrice", details.MinSellingPrice);
        Amount(errors, "mrp", details.Mrp);
        errors.AddIf(details.MinSellingPrice > details.SellingPrice, "minSellingPrice", "The minimum selling price cannot be above the selling price.");
        errors.AddIf(details.Mrp is { } mrp && details.SellingPrice > mrp, "sellingPrice", "The selling price cannot be above the MRP.");

        errors.AddIf(!GstRates.IsAllowed(details.GstRate), "gstRate", "Choose a GST rate from the list.");
        errors.AddIf(details.HsnCode is not null && !HsnCode.IsValid(details.HsnCode), "hsnCode", "An HSN or SAC code is 4, 6 or 8 digits.");

        Quantity(errors, "minStockLevel", details.MinStockLevel);
        Quantity(errors, "maxStockLevel", details.MaxStockLevel);
        errors.AddIf(details.MinStockLevel is { } min && details.MaxStockLevel is { } max && max < min,
            "maxStockLevel", "The maximum stock level cannot be below the minimum.");

        errors.AddIf(details.PriorityOrder is < 0 or > MaxPriorityOrder, "priorityOrder", $"Enter a whole number from 0 to {MaxPriorityOrder}.");

        errors.AddIf(details.TrackingMode == TrackingMode.Serial, "trackingMode", "Serial number tracking is not available yet.");
        errors.AddIf(details.TrackExpiry && details.TrackingMode != TrackingMode.Batch, "trackExpiry", "Expiry tracking needs batch tracking.");
    }

    public static bool HasAtMostDecimals(decimal value, int decimals) => decimal.Round(value, decimals) == value;

    private static void Amount(FieldErrors errors, string field, decimal? value)
    {
        if (value is not { } amount)
        {
            return;
        }

        errors.AddIf(amount < 0, field, "Enter zero or more.")
            .AddIf(amount > MaxAmount, field, "This amount is too large.")
            .AddIf(!HasAtMostDecimals(amount, 4), field, "Use at most 4 decimal places.");
    }

    private static void Quantity(FieldErrors errors, string field, decimal? value)
    {
        if (value is not { } quantity)
        {
            return;
        }

        errors.AddIf(quantity < 0, field, "Enter zero or more.")
            .AddIf(quantity > MaxAmount, field, "This quantity is too large.")
            .AddIf(!HasAtMostDecimals(quantity, 3), field, "Use at most 3 decimal places.");
    }
}

/// <summary>
/// A product (catalog.products). Stock is always held in <see cref="BaseUnitId"/>; <see cref="Units"/> lists the other
/// packs it is bought or sold in. Products are archived, never deleted: invoices and stock history point at them.
/// </summary>
public sealed class Product : ITenantOwned, IAuditable
{
    private readonly List<ProductUnit> _units = [];
    private readonly List<ProductBarcode> _barcodes = [];

    private Product()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    public string Sku { get; private set; } = null!;

    public string Name { get; private set; } = null!;

    public string? Description { get; private set; }

    public Guid? CategoryId { get; private set; }

    public Guid BaseUnitId { get; private set; }

    public decimal PurchasePrice { get; private set; }

    public decimal SellingPrice { get; private set; }

    public decimal? MinSellingPrice { get; private set; }

    public decimal? Mrp { get; private set; }

    /// <summary>Retail prices in India are usually quoted including GST.</summary>
    public bool PriceIncludesTax { get; private set; } = true;

    public decimal GstRate { get; private set; }

    public string? HsnCode { get; private set; }

    public decimal? MinStockLevel { get; private set; }

    public decimal? MaxStockLevel { get; private set; }

    public TrackingMode TrackingMode { get; private set; }

    public bool TrackExpiry { get; private set; }

    /// <summary>Where the product comes in picture lists (billing, Record stock, the phone): smaller first, no number counts as 0 (so comes first); then by name.</summary>
    public int? PriorityOrder { get; private set; }

    public string? Brand { get; private set; }

    public string? Model { get; private set; }

    public ProductStatus Status { get; private set; }

    public Guid? ImageFileId { get; private set; }

    /// <summary>PostgreSQL xmin: changes on every update, so a stale edit is detected instead of overwriting.</summary>
    public uint Version { get; private set; }

    public DateTimeOffset CreatedAt { get; private set; }

    public Guid? CreatedBy { get; private set; }

    public DateTimeOffset? UpdatedAt { get; private set; }

    public Guid? UpdatedBy { get; private set; }

    public IReadOnlyList<ProductUnit> Units => _units;

    public IReadOnlyList<ProductBarcode> Barcodes => _barcodes;

    /// <summary>Creates a product from validated <paramref name="details"/> and a normalized <paramref name="sku"/>.</summary>
    public static Product Create(string sku, ProductDetails details, DateTimeOffset now)
    {
        var product = new Product { Id = Ids.New(now), Sku = sku, Status = ProductStatus.Active, CreatedAt = now };
        product.Apply(details);
        return product;
    }

    public void ChangeSku(string sku) => Sku = sku;

    /// <summary>Replaces the editable fields with validated <paramref name="details"/>.</summary>
    public void Apply(ProductDetails details)
    {
        ArgumentNullException.ThrowIfNull(details);
        Name = details.Name;
        Description = details.Description;
        CategoryId = details.CategoryId;
        BaseUnitId = details.BaseUnitId;
        PurchasePrice = details.PurchasePrice;
        SellingPrice = details.SellingPrice;
        MinSellingPrice = details.MinSellingPrice;
        Mrp = details.Mrp;
        PriceIncludesTax = details.PriceIncludesTax;
        GstRate = details.GstRate;
        HsnCode = details.HsnCode;
        MinStockLevel = details.MinStockLevel;
        MaxStockLevel = details.MaxStockLevel;
        TrackingMode = details.TrackingMode;
        TrackExpiry = details.TrackExpiry;
        PriorityOrder = details.PriorityOrder;
        Brand = details.Brand;
        Model = details.Model;
    }

    public void SetStatus(ProductStatus status) => Status = status;

    public void SetImage(Guid? fileId) => ImageFileId = fileId;

    /// <summary>
    /// Replaces the alternate units. Rows for units that stay keep their id, so barcodes on them stay attached.
    /// Errors are reported against <c>units</c>.
    /// </summary>
    public void SetUnits(IReadOnlyList<ProductUnitInput> units, FieldErrors errors, DateTimeOffset now)
    {
        ArgumentNullException.ThrowIfNull(units);
        ArgumentNullException.ThrowIfNull(errors);
        if (units.Any(u => u.UnitId == BaseUnitId))
        {
            errors.Add("units", "The base unit cannot also be an alternate unit.");
        }

        if (units.Select(u => u.UnitId).Distinct().Count() != units.Count)
        {
            errors.Add("units", "Each unit can be added once.");
        }

        foreach (var unit in units)
        {
            errors.AddIf(unit.ConversionFactor <= 0 || unit.ConversionFactor > ProductRules.MaxConversionFactor, "units", "A conversion factor is more than 0 and at most 1,000,000.")
                .AddIf(!ProductRules.HasAtMostDecimals(unit.ConversionFactor, 6), "units", "A conversion factor has at most 6 decimal places.")
                .AddIf(unit.SellingPrice is < 0 or > ProductRules.MaxAmount, "units", "A unit selling price is zero or more.")
                .AddIf(unit.SellingPrice is { } price && !ProductRules.HasAtMostDecimals(price, 4), "units", "Use at most 4 decimal places in unit prices.");
        }

        errors.AddIf(units.Count(u => u.IsDefaultSale) > 1, "units", "Only one unit can be the default for sales.")
            .AddIf(units.Count(u => u.IsDefaultPurchase) > 1, "units", "Only one unit can be the default for purchases.");

        var kept = units.Select(u => u.UnitId).ToHashSet();
        var removed = _units.Where(u => !kept.Contains(u.UnitId)).ToList();
        if (removed.Any(u => _barcodes.Any(b => b.ProductUnitId == u.Id)))
        {
            errors.Add("units", "Remove the barcodes printed on a unit before removing the unit.");
        }

        if (!errors.IsEmpty)
        {
            return;
        }

        foreach (var unit in removed)
        {
            _units.Remove(unit);
        }

        foreach (var input in units)
        {
            var existing = _units.FirstOrDefault(u => u.UnitId == input.UnitId);
            if (existing is null)
            {
                _units.Add(ProductUnit.Create(this, input, now));
            }
            else
            {
                existing.Update(input);
            }
        }
    }

    /// <summary>
    /// Replaces the barcodes. Symbology is detected when not given; one barcode is primary (the first, if none is
    /// marked). Uniqueness across the tenant's products is checked by the caller. Errors go against <c>barcodes</c>.
    /// </summary>
    public void SetBarcodes(IReadOnlyList<ProductBarcodeInput> barcodes, FieldErrors errors, DateTimeOffset now)
    {
        ArgumentNullException.ThrowIfNull(barcodes);
        ArgumentNullException.ThrowIfNull(errors);
        var normalized = barcodes.Select(b => b with { Code = (b.Code ?? string.Empty).Trim() }).ToList();
        if (normalized.Select(b => b.Code).Distinct(StringComparer.Ordinal).Count() != normalized.Count)
        {
            errors.Add("barcodes", "The same barcode is listed twice.");
        }

        errors.AddIf(normalized.Count(b => b.IsPrimary) > 1, "barcodes", "Only one barcode can be the main one.");

        var resolved = new List<(ProductBarcodeInput Input, BarcodeSymbology Symbology, Guid? ProductUnitId)>();
        foreach (var input in normalized)
        {
            var symbology = input.Symbology ?? BarcodeRules.Detect(input.Code);
            if (BarcodeRules.Validate(input.Code, symbology) is { } problem)
            {
                errors.Add("barcodes", $"{input.Code}: {problem}");
                continue;
            }

            Guid? productUnitId = null;
            if (input.UnitId is { } unitId && unitId != BaseUnitId)
            {
                productUnitId = _units.FirstOrDefault(u => u.UnitId == unitId)?.Id;
                if (productUnitId is null)
                {
                    errors.Add("barcodes", $"{input.Code}: add that unit to the product first.");
                    continue;
                }
            }

            resolved.Add((input, symbology, productUnitId));
        }

        if (!errors.IsEmpty)
        {
            return;
        }

        var primaryIndex = Math.Max(0, resolved.FindIndex(r => r.Input.IsPrimary));
        _barcodes.RemoveAll(b => !resolved.Any(r => string.Equals(r.Input.Code, b.Code, StringComparison.Ordinal)));
        for (var i = 0; i < resolved.Count; i++)
        {
            var (input, symbology, productUnitId) = resolved[i];
            var existing = _barcodes.FirstOrDefault(b => string.Equals(b.Code, input.Code, StringComparison.Ordinal));
            if (existing is null)
            {
                _barcodes.Add(ProductBarcode.Create(this, input.Code, symbology, productUnitId, i == primaryIndex, now));
            }
            else
            {
                existing.Update(symbology, productUnitId, i == primaryIndex);
            }
        }
    }
}

/// <summary>An alternate unit of a product (catalog.product_units).</summary>
public sealed class ProductUnit : ITenantOwned
{
    private ProductUnit()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    public Guid ProductId { get; private set; }

    public Guid UnitId { get; private set; }

    /// <summary>How many base units one of this unit holds.</summary>
    public decimal ConversionFactor { get; private set; }

    /// <summary>Null = base selling price × factor.</summary>
    public decimal? SellingPrice { get; private set; }

    public bool IsDefaultSale { get; private set; }

    public bool IsDefaultPurchase { get; private set; }

    internal static ProductUnit Create(Product product, ProductUnitInput input, DateTimeOffset now)
    {
        var unit = new ProductUnit { Id = Ids.New(now), TenantId = product.TenantId, ProductId = product.Id, UnitId = input.UnitId };
        unit.Update(input);
        return unit;
    }

    internal void Update(ProductUnitInput input)
    {
        ConversionFactor = input.ConversionFactor;
        SellingPrice = input.SellingPrice;
        IsDefaultSale = input.IsDefaultSale;
        IsDefaultPurchase = input.IsDefaultPurchase;
    }
}

/// <summary>A barcode of a product (catalog.product_barcodes); unique per tenant.</summary>
public sealed class ProductBarcode : ITenantOwned
{
    private ProductBarcode()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    public Guid ProductId { get; private set; }

    /// <summary>Set when the barcode is on a pack (a box): scanning it sells that unit.</summary>
    public Guid? ProductUnitId { get; private set; }

    public string Code { get; private set; } = null!;

    public BarcodeSymbology Symbology { get; private set; }

    public bool IsPrimary { get; private set; }

    internal static ProductBarcode Create(Product product, string code, BarcodeSymbology symbology, Guid? productUnitId, bool isPrimary, DateTimeOffset now) => new()
    {
        Id = Ids.New(now),
        TenantId = product.TenantId,
        ProductId = product.Id,
        Code = code,
        Symbology = symbology,
        ProductUnitId = productUnitId,
        IsPrimary = isPrimary,
    };

    internal void Update(BarcodeSymbology symbology, Guid? productUnitId, bool isPrimary)
    {
        Symbology = symbology;
        ProductUnitId = productUnitId;
        IsPrimary = isPrimary;
    }
}
