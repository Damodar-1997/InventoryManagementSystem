using Inventory.Application.Abstractions;
using Inventory.Domain.Tenancy;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.DependencyInjection;

namespace Inventory.Infrastructure.Identity;

/// <summary>
/// Whether a session is still live, so logout, revocation, password change and theft detection end access tokens
/// within seconds instead of at their 15-minute expiry. Checked by the API on every authenticated request.
/// </summary>
public interface ISessionCache
{
    Task<bool> IsActiveAsync(Guid sessionId, CancellationToken cancellationToken);

    void Invalidate(Guid sessionId);
}

/// <summary>
/// In-process caches. They assume one API instance (docs/adr/0004); with several instances an invalidation reaches
/// only the instance that made the change, and the others catch up within the TTL.
/// </summary>
internal sealed class SessionCache(IServiceScopeFactory scopes, IMemoryCache cache, IClock clock) : ISessionCache
{
    private static readonly TimeSpan Ttl = TimeSpan.FromSeconds(30);

    public async Task<bool> IsActiveAsync(Guid sessionId, CancellationToken cancellationToken)
    {
        if (cache.TryGetValue(Key(sessionId), out bool active))
        {
            return active;
        }

        var scope = scopes.CreateAsyncScope();
        await using (scope.ConfigureAwait(false))
        {
            scope.ServiceProvider.GetRequiredService<TenantContext>().EnterSystemScope();
            var db = scope.ServiceProvider.GetRequiredService<InventoryDbContext>();
            var now = clock.UtcNow;
            active = await db.RefreshTokens.AnyAsync(
                t => t.SessionId == sessionId && t.RevokedAt == null && t.ExpiresAt > now && t.SessionExpiresAt > now,
                cancellationToken).ConfigureAwait(false);
        }

        cache.Set(Key(sessionId), active, Ttl);
        return active;
    }

    public void Invalidate(Guid sessionId) => cache.Remove(Key(sessionId));

    private static string Key(Guid sessionId) => $"session:{sessionId:N}";
}

internal sealed class TenantAccessCache(IServiceScopeFactory scopes, IMemoryCache cache) : ITenantAccessCache
{
    private static readonly TimeSpan Ttl = TimeSpan.FromSeconds(60);

    public async Task<TenantAccess?> GetAsync(Guid tenantId, CancellationToken cancellationToken)
    {
        if (cache.TryGetValue(Key(tenantId), out TenantAccess? access))
        {
            return access;
        }

        var scope = scopes.CreateAsyncScope();
        await using (scope.ConfigureAwait(false))
        {
            scope.ServiceProvider.GetRequiredService<TenantContext>().EnterSystemScope();
            var db = scope.ServiceProvider.GetRequiredService<InventoryDbContext>();
            var row = await db.TenantSet.AsNoTracking().Where(t => t.Id == tenantId)
                .Select(t => new { t.Status, t.ContextVersion })
                .FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);
            access = row is null ? null : new TenantAccess(TenantLifecycle.AllowsAccess(row.Status), row.ContextVersion);
        }

        cache.Set(Key(tenantId), access, Ttl);
        return access;
    }

    public void Invalidate(Guid tenantId) => cache.Remove(Key(tenantId));

    private static string Key(Guid tenantId) => $"tenant-access:{tenantId:N}";
}