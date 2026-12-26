namespace Inventory.Domain.Tenancy;

/// <summary>Tenant lifecycle (docs/design/03 §1.5): pending → active ↔ suspended → deactivated.</summary>
public enum TenantStatus
{
    Pending,
    Active,
    Suspended,

    /// <summary>Closed. Data is kept (GST record retention); purging is a separate, later procedure.</summary>
    Deactivated,
}

public static class TenantLifecycle
{
    public static bool CanTransition(TenantStatus from, TenantStatus to) => (from, to) switch
    {
        (TenantStatus.Pending, TenantStatus.Active) => true,
        (TenantStatus.Pending, TenantStatus.Deactivated) => true,
        (TenantStatus.Active, TenantStatus.Suspended) => true,
        (TenantStatus.Active, TenantStatus.Deactivated) => true,
        (TenantStatus.Suspended, TenantStatus.Active) => true,
        (TenantStatus.Suspended, TenantStatus.Deactivated) => true,
        _ => false,
    };

    /// <summary>Only active tenants can sign in, refresh tokens or call tenant APIs.</summary>
    public static bool AllowsAccess(TenantStatus status) => status == TenantStatus.Active;

    /// <summary>Database value (platform.tenants.status).</summary>
    public static string ToDbValue(TenantStatus status) => status switch
    {
        TenantStatus.Pending => "pending",
        TenantStatus.Active => "active",
        TenantStatus.Suspended => "suspended",
        TenantStatus.Deactivated => "deactivated",
        _ => throw new ArgumentOutOfRangeException(nameof(status), status, null),
    };

    public static TenantStatus FromDbValue(string value) => value switch
    {
        "pending" => TenantStatus.Pending,
        "active" => TenantStatus.Active,
        "suspended" => TenantStatus.Suspended,
        "deactivated" => TenantStatus.Deactivated,
        _ => throw new ArgumentOutOfRangeException(nameof(value), value, "Unknown tenant status."),
    };
}
