using Inventory.Application.Abstractions;
using Inventory.Application.Authorization;
using Inventory.Application.Features;
using Inventory.Domain.Authorization;
using Inventory.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Inventory.Infrastructure.Authorization;

/// <inheritdoc cref="IPermissionService"/>
/// <remarks>
/// Tenant users are cached under the tenant's context version, which every feature, role and override change bumps,
/// so a stale set can never outlive a change by more than the tenant-access TTL. Platform users are cached for 60 s.
/// </remarks>
internal sealed class PermissionService(
    InventoryDbContext db,
    ITenantContext context,
    IFeatureGate features,
    ITenantAccessCache tenantAccess,
    IMemoryCache cache) : IPermissionService
{
    private static readonly TimeSpan Ttl = TimeSpan.FromSeconds(60);
    private static readonly IReadOnlySet<string> None = new HashSet<string>();
    private IReadOnlySet<string>? _current;

    public async Task<IReadOnlySet<string>> GetEffectiveAsync(CancellationToken cancellationToken)
    {
        if (_current is not null)
        {
            return _current;
        }

        if (context.UserId is not { } userId)
        {
            return None;
        }

        _current = await ForUserAsync(userId, context.TenantId, cancellationToken).ConfigureAwait(false);
        return _current;
    }

    public void InvalidateUser(Guid userId) => cache.Remove(Key(userId, version: null));

    /// <summary>Effective permissions of any user of <paramref name="tenantId"/> (null = platform user).</summary>
    internal async Task<IReadOnlySet<string>> ForUserAsync(Guid userId, Guid? tenantId, CancellationToken cancellationToken)
    {
        long? version = null;
        if (tenantId is { } tid)
        {
            version = (await tenantAccess.GetAsync(tid, cancellationToken).ConfigureAwait(false))?.ContextVersion ?? 0;
        }

        var key = Key(userId, version);
        if (cache.TryGetValue(key, out IReadOnlySet<string>? cached) && cached is not null)
        {
            return cached;
        }

        var roleGrants = await db.UserRoles.AsNoTracking()
            .Where(ur => ur.UserId == userId)
            .Join(db.RolePermissions, ur => ur.RoleId, rp => rp.RoleId, (_, rp) => rp.PermissionId)
            .Join(db.Permissions, id => id, p => p.Id, (_, p) => p.Code)
            .Distinct()
            .ToListAsync(cancellationToken).ConfigureAwait(false);

        var overrides = await db.UserPermissions.AsNoTracking()
            .Where(up => up.UserId == userId)
            .Join(db.Permissions, up => up.PermissionId, p => p.Id, (up, p) => new { p.Code, up.IsGranted })
            .ToListAsync(cancellationToken).ConfigureAwait(false);

        var effectiveFeatures = tenantId is { } t
            ? await features.GetEffectiveAsync(t, cancellationToken).ConfigureAwait(false)
            : None;

        var effective = EffectivePermissions.Resolve(
            roleGrants,
            overrides.Select(o => new PermissionOverride(o.Code, o.IsGranted)),
            effectiveFeatures,
            isPlatformUser: tenantId is null);

        cache.Set(key, effective, Ttl);
        return effective;
    }

    private static string Key(Guid userId, long? version) =>
        version is null ? $"perm:{userId:N}:platform" : $"perm:{userId:N}:v{version}";
}
