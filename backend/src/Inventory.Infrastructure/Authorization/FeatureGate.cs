using Inventory.Application.Abstractions;
using Inventory.Application.Features;
using Inventory.Domain.Features;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared.Results;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Inventory.Infrastructure.Authorization;

/// <inheritdoc cref="IFeatureGate"/>
/// <remarks>Cached per tenant for 60 s in process (single instance, docs/adr/0004); every change invalidates it.</remarks>
internal sealed class FeatureGate(InventoryDbContext db, ITenantContext context, IMemoryCache cache) : IFeatureGate
{
    private static readonly TimeSpan Ttl = TimeSpan.FromSeconds(60);

    public async Task<IReadOnlySet<string>> GetEffectiveAsync(Guid tenantId, CancellationToken cancellationToken)
    {
        if (cache.TryGetValue(Key(tenantId), out IReadOnlySet<string>? effective) && effective is not null)
        {
            return effective;
        }

        // platform.tenant_features is not under RLS, so the tenant is always named explicitly here.
        var switchedOn = await db.TenantFeatureSet.AsNoTracking()
            .Where(tf => tf.TenantId == tenantId && tf.IsEnabled)
            .Join(db.FeatureSet.Where(f => f.IsActive), tf => tf.FeatureId, f => f.Id, (_, f) => f.Code)
            .ToListAsync(cancellationToken).ConfigureAwait(false);

        effective = Compute(switchedOn);
        cache.Set(Key(tenantId), effective, Ttl);
        return effective;
    }

    public async Task<bool> IsEnabledAsync(string featureCode, CancellationToken cancellationToken) =>
        context.TenantId is { } tenantId
        && (await GetEffectiveAsync(tenantId, cancellationToken).ConfigureAwait(false)).Contains(featureCode);

    public async Task<Result> EnsureAsync(string featureCode, CancellationToken cancellationToken) =>
        await IsEnabledAsync(featureCode, cancellationToken).ConfigureAwait(false)
            ? Result.Success()
            : Error.Forbidden(
                ErrorCodes.FeatureDisabled,
                "This feature is not enabled for your business.",
                new Dictionary<string, object?> { ["feature"] = featureCode });

    public void Invalidate(Guid tenantId) => cache.Remove(Key(tenantId));

    /// <summary>Core features are always on; everything else must be switched on with its dependencies effective.</summary>
    internal static IReadOnlySet<string> Compute(IEnumerable<string> switchedOn) =>
        FeatureCatalog.Graph.Effective(switchedOn.Concat(FeatureCatalog.All.Where(f => f.IsCore).Select(f => f.Code)));

    private static string Key(Guid tenantId) => $"features:{tenantId:N}";
}
