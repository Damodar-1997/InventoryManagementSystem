using System.Net;
using Inventory.Domain.Features;
using Inventory.Domain.Tenancy;
using Microsoft.EntityFrameworkCore.Storage.ValueConversion;

namespace Inventory.Infrastructure.Persistence;

/// <summary>PostgreSQL schema names (docs/design/02).</summary>
internal static class Schemas
{
    public const string Platform = "platform";
    public const string Identity = "identity";
    public const string Org = "org";
    public const string Sys = "sys";
    public const string Catalog = "catalog";
    public const string Inventory = "inventory";
    public const string Sales = "sales";
    public const string Finance = "finance";
}

/// <summary>Enum ↔ database string mappings. Values match the CHECK constraints in the schema.</summary>
internal static class ValueMaps
{
    public static readonly ValueConverter<string?, IPAddress?> IpAddressConverter = new(
        v => v == null ? null : ParseIp(v),
        v => v == null ? null : v.ToString());

    public static string ToDb(GstScheme value) => value switch
    {
        GstScheme.Regular => "regular",
        GstScheme.Composition => "composition",
        GstScheme.Unregistered => "unregistered",
        _ => throw new ArgumentOutOfRangeException(nameof(value), value, null),
    };

    public static GstScheme GstSchemeFromDb(string value) => value switch
    {
        "regular" => GstScheme.Regular,
        "composition" => GstScheme.Composition,
        "unregistered" => GstScheme.Unregistered,
        _ => throw new ArgumentOutOfRangeException(nameof(value), value, null),
    };

    public static string ToDb(FeatureChangeSource value) => value switch
    {
        FeatureChangeSource.Manual => "manual",
        FeatureChangeSource.Plan => "plan",
        FeatureChangeSource.Cascade => "cascade",
        FeatureChangeSource.TenantCreated => "tenant_created",
        _ => throw new ArgumentOutOfRangeException(nameof(value), value, null),
    };

    public static FeatureChangeSource ChangeSourceFromDb(string value) => value switch
    {
        "manual" => FeatureChangeSource.Manual,
        "plan" => FeatureChangeSource.Plan,
        "cascade" => FeatureChangeSource.Cascade,
        "tenant_created" => FeatureChangeSource.TenantCreated,
        _ => throw new ArgumentOutOfRangeException(nameof(value), value, null),
    };

    public static Domain.Catalog.ProductStatus ProductStatusFromDb(string value) =>
        Domain.Catalog.CatalogNames.ParseStatus(value) ?? throw new ArgumentOutOfRangeException(nameof(value), value, null);

    public static Domain.Catalog.TrackingMode TrackingFromDb(string value) =>
        Domain.Catalog.CatalogNames.ParseTracking(value) ?? throw new ArgumentOutOfRangeException(nameof(value), value, null);

    public static Domain.Catalog.BarcodeSymbology SymbologyFromDb(string value) =>
        Domain.Catalog.CatalogNames.ParseSymbology(value) ?? throw new ArgumentOutOfRangeException(nameof(value), value, null);

    // Callers only pass HttpContext.Connection.RemoteIpAddress strings; anything unparsable is stored as null.
    private static IPAddress? ParseIp(string value) => IPAddress.TryParse(value, out var ip) ? ip : null;
}

/// <summary>Stock enum ↔ database string mappings.</summary>
internal static class StockValueMaps
{
    public static Domain.Stock.StockTxnType TxnTypeFromDb(string value) =>
        Domain.Stock.StockNames.ParseTxnType(value) ?? throw new ArgumentOutOfRangeException(nameof(value), value, null);

    public static Domain.Stock.AdjustmentType AdjustmentTypeFromDb(string value) =>
        Domain.Stock.StockNames.ParseAdjustmentType(value) ?? throw new ArgumentOutOfRangeException(nameof(value), value, null);

    public static Domain.Stock.AdjustmentStatus AdjustmentStatusFromDb(string value) =>
        Domain.Stock.StockNames.ParseAdjustmentStatus(value) ?? throw new ArgumentOutOfRangeException(nameof(value), value, null);
}
