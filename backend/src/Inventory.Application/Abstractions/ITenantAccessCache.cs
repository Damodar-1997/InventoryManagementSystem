namespace Inventory.Application.Abstractions;

/// <summary>A tenant's access state: whether it may use the system, and the version of its feature/permission context.</summary>
public sealed record TenantAccess(bool IsActive, long ContextVersion);

/// <summary>
/// Tenant status and context version, cached briefly (60 s). Checked at sign-in, refresh and on every tenant request
/// (403 <c>tenant_inactive</c>). Anything that changes a tenant's status, features, roles or user permissions bumps the
/// tenant's context version and must call <see cref="Invalidate"/>.
/// </summary>
public interface ITenantAccessCache
{
    /// <summary>Null when the tenant does not exist.</summary>
    Task<TenantAccess?> GetAsync(Guid tenantId, CancellationToken cancellationToken);

    async Task<bool> IsActiveAsync(Guid tenantId, CancellationToken cancellationToken) =>
        (await GetAsync(tenantId, cancellationToken).ConfigureAwait(false))?.IsActive == true;

    void Invalidate(Guid tenantId);
}
