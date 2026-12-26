using static Inventory.Domain.Features.FeatureCodes;

namespace Inventory.Domain.Features;

/// <summary>A seeded plan: a named set of features (docs/design/03 §4.5).</summary>
public sealed record PlanDefinition(string Code, string Name, string Description, bool IsDefault, IReadOnlySet<string> Features);

/// <summary>
/// Plans created on first start. After that, plans are data edited by Super Admin; editing a plan never changes
/// existing tenants silently ("apply plan to tenant" is an explicit action).
/// </summary>
public static class FeaturePlanCatalog
{
    private static readonly string[] Basic = [Products, Barcode, InventoryManagement, Customers, Sales, Gst];

    private static readonly string[] Standard =
    [
        .. Basic, Suppliers, Purchases, Finance, Expenses, BatchTracking, Expiry, Notifications, AuditLogs, TwoFactor, MobileApp,
    ];

    public static IReadOnlyList<PlanDefinition> All { get; } =
    [
        new("BASIC", "Basic", "Billing with stock for a single shop.", false, Basic.ToHashSet(StringComparer.Ordinal)),
        new("STANDARD", "Standard", "Billing, stock, purchases and money for a growing shop.", true, Standard.ToHashSet(StringComparer.Ordinal)),
        new("COMPLETE", "Complete", "Every feature, including branches, transfers and offline billing.", false,
            FeatureCatalog.All.Select(f => f.Code).ToHashSet(StringComparer.Ordinal)),
    ];
}
