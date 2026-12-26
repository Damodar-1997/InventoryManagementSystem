namespace Inventory.Domain.Catalog;

/// <summary>The lower-case names catalog enums have in the database and the API.</summary>
public static class CatalogNames
{
    public static string Of(ProductStatus value) => value switch
    {
        ProductStatus.Active => "active",
        ProductStatus.Inactive => "inactive",
        ProductStatus.Archived => "archived",
        _ => throw new ArgumentOutOfRangeException(nameof(value), value, null),
    };

    public static string Of(TrackingMode value) => value switch
    {
        TrackingMode.None => "none",
        TrackingMode.Batch => "batch",
        TrackingMode.Serial => "serial",
        _ => throw new ArgumentOutOfRangeException(nameof(value), value, null),
    };

    public static string Of(BarcodeSymbology value) => value switch
    {
        BarcodeSymbology.Ean13 => "ean13",
        BarcodeSymbology.Ean8 => "ean8",
        BarcodeSymbology.UpcA => "upca",
        BarcodeSymbology.Code128 => "code128",
        BarcodeSymbology.Qr => "qr",
        _ => throw new ArgumentOutOfRangeException(nameof(value), value, null),
    };

    public static ProductStatus? ParseStatus(string? value) => value?.Trim().ToUpperInvariant() switch
    {
        "ACTIVE" => ProductStatus.Active,
        "INACTIVE" => ProductStatus.Inactive,
        "ARCHIVED" => ProductStatus.Archived,
        _ => null,
    };

    public static TrackingMode? ParseTracking(string? value) => value?.Trim().ToUpperInvariant() switch
    {
        "NONE" or "" or null => TrackingMode.None,
        "BATCH" => TrackingMode.Batch,
        "SERIAL" => TrackingMode.Serial,
        _ => null,
    };

    public static BarcodeSymbology? ParseSymbology(string? value) => value?.Trim().ToUpperInvariant() switch
    {
        "EAN13" or "EAN-13" => BarcodeSymbology.Ean13,
        "EAN8" or "EAN-8" => BarcodeSymbology.Ean8,
        "UPCA" or "UPC-A" => BarcodeSymbology.UpcA,
        "CODE128" or "CODE-128" => BarcodeSymbology.Code128,
        "QR" => BarcodeSymbology.Qr,
        _ => null,
    };
}
