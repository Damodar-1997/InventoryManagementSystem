using Inventory.Shared.Paging;
using Inventory.Shared.Results;

namespace Inventory.Application.Catalog;

// ---- Categories ---------------------------------------------------------------------------------------------------

/// <summary>A category; <see cref="ParentId"/> is null for a top-level category.</summary>
public sealed record CategoryView(Guid Id, Guid? ParentId, string Name, bool IsActive, int ProductCount);

public sealed record SaveCategoryRequest(string? Name, Guid? ParentId);

public interface ICategoryService
{
    /// <summary>Every category of the business, active and inactive, top-level first then by name.</summary>
    Task<IReadOnlyList<CategoryView>> ListAsync(CancellationToken cancellationToken);

    Task<Result<CategoryView>> CreateAsync(SaveCategoryRequest request, CancellationToken cancellationToken);

    Task<Result<CategoryView>> UpdateAsync(Guid id, SaveCategoryRequest request, CancellationToken cancellationToken);

    Task<Result<CategoryView>> SetActiveAsync(Guid id, bool active, CancellationToken cancellationToken);
}

// ---- Units --------------------------------------------------------------------------------------------------------

public sealed record UnitView(Guid Id, string Code, string Name, short DecimalPlaces, string? UqcCode, bool IsSystem, bool IsActive);

public sealed record CreateUnitRequest(string? Code, string? Name, short? DecimalPlaces, string? UqcCode);

public sealed record UpdateUnitRequest(string? Name, short? DecimalPlaces, string? UqcCode);

public interface IUnitService
{
    Task<IReadOnlyList<UnitView>> ListAsync(CancellationToken cancellationToken);

    Task<Result<UnitView>> CreateAsync(CreateUnitRequest request, CancellationToken cancellationToken);

    Task<Result<UnitView>> UpdateAsync(Guid id, UpdateUnitRequest request, CancellationToken cancellationToken);

    Task<Result<UnitView>> SetActiveAsync(Guid id, bool active, CancellationToken cancellationToken);
}

// ---- Products -----------------------------------------------------------------------------------------------------

/// <summary>
/// Product list filters. Q matches name or SKU (contains) or a barcode exactly. Status: active, inactive, archived or
/// all (default: active and inactive). Sort: name (default), sku, price or updated; prefix with - for descending.
/// </summary>
public sealed record ProductListQuery(string? Q, Guid? CategoryId, string? Status, string? Sort, int? Page, int? PageSize);

public sealed record ProductListItem(
    Guid Id,
    string Sku,
    string Name,
    Guid? CategoryId,
    string? CategoryName,
    string BaseUnitCode,
    decimal SellingPrice,
    decimal? Mrp,
    decimal GstRate,
    string Status,
    string? PrimaryBarcode,
    bool HasImage,
    string? Brand = null,
    string? Model = null,
    Guid? ImageId = null);

/// <summary>A search-as-you-type hit. When the query was a barcode, <see cref="MatchedUnitId"/> is the pack it is printed on.</summary>
public sealed record ProductLookupItem(
    Guid Id,
    string Sku,
    string Name,
    string BaseUnitCode,
    decimal SellingPrice,
    decimal? Mrp,
    decimal GstRate,
    string? PrimaryBarcode,
    string? MatchedBarcode,
    Guid? MatchedUnitId,
    Guid? ImageId);

public sealed record ProductUnitView(Guid UnitId, string UnitCode, decimal ConversionFactor, decimal? SellingPrice, bool IsDefaultSale, bool IsDefaultPurchase);

/// <summary>A barcode; UnitId is the unit it is printed on, null for the base unit.</summary>
public sealed record ProductBarcodeView(string Code, string Symbology, Guid? UnitId, bool IsPrimary);

/// <summary>
/// A product. PurchasePrice is null when the caller may not see costs (products.cost.view). Send Version back when
/// saving; a mismatch means someone else saved first.
/// </summary>
public sealed record ProductDetail(
    Guid Id,
    string Sku,
    string Name,
    string? Description,
    Guid? CategoryId,
    Guid BaseUnitId,
    string BaseUnitCode,
    decimal? PurchasePrice,
    decimal SellingPrice,
    decimal? MinSellingPrice,
    decimal? Mrp,
    bool PriceIncludesTax,
    decimal GstRate,
    string? HsnCode,
    decimal? MinStockLevel,
    decimal? MaxStockLevel,
    string TrackingMode,
    bool TrackExpiry,
    string Status,
    bool HasImage,
    Guid? ImageId,
    int? PriorityOrder,
    string? Brand,
    string? Model,
    IReadOnlyList<ProductUnitView> Units,
    IReadOnlyList<ProductBarcodeView> Barcodes,
    uint Version,
    DateTimeOffset CreatedAt,
    DateTimeOffset? UpdatedAt);

public sealed record ProductUnitRequest(Guid UnitId, decimal ConversionFactor, decimal? SellingPrice, bool IsDefaultSale, bool IsDefaultPurchase);

public sealed record ProductBarcodeRequest(string? Code, string? Symbology, Guid? UnitId, bool IsPrimary);

/// <summary>
/// Create or replace a product. On update, <see cref="PurchasePrice"/> and <see cref="Barcodes"/> left null keep their
/// current values (callers without products.cost.view or barcodes.manage leave them out). <see cref="Sku"/> left
/// empty on create gets the next P00001-style code.
/// </summary>
public sealed record SaveProductRequest(
    string? Sku,
    string? Name,
    string? Description,
    Guid? CategoryId,
    Guid? BaseUnitId,
    decimal? PurchasePrice,
    decimal? SellingPrice,
    decimal? MinSellingPrice,
    decimal? Mrp,
    bool? PriceIncludesTax,
    decimal? GstRate,
    string? HsnCode,
    decimal? MinStockLevel,
    decimal? MaxStockLevel,
    string? TrackingMode,
    bool? TrackExpiry,
    IReadOnlyList<ProductUnitRequest>? Units,
    IReadOnlyList<ProductBarcodeRequest>? Barcodes,
    uint? Version,
    int? PriorityOrder = null,
    string? Brand = null,
    string? Model = null);

public sealed record SetProductStatusRequest(string? Status);

/// <summary>An uploaded file as the service sees it: bytes already read and size-checked by the API.</summary>
public sealed record UploadedFile(string FileName, string ContentType, byte[] Content);

/// <summary>A stored file to send back.</summary>
public sealed record FileDownload(Stream Content, string ContentType, string FileName);

public interface IProductService
{
    Task<PagedResult<ProductListItem>> ListAsync(ProductListQuery query, CancellationToken cancellationToken);

    /// <summary>Every product matching the filters (page ignored), at most <paramref name="limit"/>, for exports.</summary>
    Task<IReadOnlyList<ProductListItem>> ListAllAsync(ProductListQuery query, int limit, CancellationToken cancellationToken);

    /// <summary>Up to 20 active products matching name, SKU or barcode, for billing and label pickers.</summary>
    Task<IReadOnlyList<ProductLookupItem>> LookupAsync(string? q, CancellationToken cancellationToken);

    Task<Result<ProductDetail>> GetAsync(Guid id, CancellationToken cancellationToken);

    Task<Result<ProductDetail>> CreateAsync(SaveProductRequest request, CancellationToken cancellationToken);

    Task<Result<ProductDetail>> UpdateAsync(Guid id, SaveProductRequest request, CancellationToken cancellationToken);

    Task<Result<ProductDetail>> SetStatusAsync(Guid id, SetProductStatusRequest request, CancellationToken cancellationToken);

    /// <summary>An in-store EAN-13 (prefix 20) not yet used by this business.</summary>
    Task<string> GenerateBarcodeAsync(CancellationToken cancellationToken);

    Task<Result<ProductDetail>> SetImageAsync(Guid id, UploadedFile file, CancellationToken cancellationToken);

    Task<Result<ProductDetail>> RemoveImageAsync(Guid id, CancellationToken cancellationToken);

    Task<Result<FileDownload>> GetImageAsync(Guid id, CancellationToken cancellationToken);
}

// ---- Import -------------------------------------------------------------------------------------------------------

/// <summary>A problem in the import file; Row is the line number (the header is line 1).</summary>
public sealed record ImportRowError(int Row, string? Column, string Message);

/// <summary>Import outcome. Committed is false for a dry run, or when any row failed: nothing is saved unless every row is valid.</summary>
public sealed record ImportResult(int TotalRows, int Created, int Updated, int CategoriesCreated, IReadOnlyList<ImportRowError> Errors, bool Committed);

public interface IProductImportService
{
    /// <summary>
    /// Imports products from CSV (see <see cref="ProductCsv.Columns"/>). All or nothing: any invalid row means nothing
    /// is saved. <paramref name="dryRun"/> only validates. Rows whose SKU exists are updated only when
    /// <paramref name="updateExisting"/> is true.
    /// </summary>
    Task<Result<ImportResult>> ImportAsync(byte[] csv, bool dryRun, bool updateExisting, CancellationToken cancellationToken);
}
