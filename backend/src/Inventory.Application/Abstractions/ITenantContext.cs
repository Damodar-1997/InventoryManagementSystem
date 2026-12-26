namespace Inventory.Application.Abstractions;

/// <summary>
/// Who is calling, for which tenant. Filled by the API from the validated access token only (never from a request
/// field). <see cref="TenantId"/> is null for Super Admin and anonymous calls.
/// </summary>
public interface ITenantContext
{
    Guid? UserId { get; }

    /// <summary>The tenant every query and insert is scoped to.</summary>
    Guid? TenantId { get; }

    Guid? SessionId { get; }

    bool IsAuthenticated { get; }

    /// <summary>True for a Super Admin token (no tenant claim, <c>pa</c> claim set).</summary>
    bool IsPlatformAdmin { get; }

    /// <summary>
    /// True when this unit of work uses the platform database role (cross-tenant: Super Admin requests, tenant
    /// provisioning, background jobs). Tenant users never run in system scope.
    /// </summary>
    bool IsSystemScope { get; }

    string? IpAddress { get; }

    string? UserAgent { get; }

    string? CorrelationId { get; }

    /// <summary>
    /// In system scope only: act on one tenant's rows until disposed (queries filtered to it, inserts stamped with it).
    /// This is the only way platform code touches tenant-owned tables.
    /// </summary>
    /// <exception cref="InvalidOperationException">Called outside system scope.</exception>
    IDisposable BeginTenantScope(Guid tenantId);
}
