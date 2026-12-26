namespace Inventory.Domain.Authorization;

/// <summary>A per-user override on top of role grants. <see cref="IsGranted"/> false is an explicit deny.</summary>
public readonly record struct PermissionOverride(string Code, bool IsGranted);

/// <summary>
/// Effective permissions = (role grants ∪ user grants) − user denies, keeping only permissions whose feature is
/// effectively enabled for the tenant (docs/design/03 §3.2). Platform permissions are never effective for a tenant user,
/// and tenant permissions are never effective for a platform user.
/// </summary>
public static class EffectivePermissions
{
    public static IReadOnlySet<string> Resolve(
        IEnumerable<string> roleGrants,
        IEnumerable<PermissionOverride> userOverrides,
        IReadOnlySet<string> effectiveFeatures,
        bool isPlatformUser)
    {
        ArgumentNullException.ThrowIfNull(roleGrants);
        ArgumentNullException.ThrowIfNull(userOverrides);
        ArgumentNullException.ThrowIfNull(effectiveFeatures);

        var overrides = userOverrides.ToList();
        var result = roleGrants.ToHashSet(StringComparer.Ordinal);
        result.UnionWith(overrides.Where(o => o.IsGranted).Select(o => o.Code));
        result.ExceptWith(overrides.Where(o => !o.IsGranted).Select(o => o.Code));

        result.RemoveWhere(code =>
        {
            if (!PermissionCatalog.Contains(code))
            {
                return true; // stale row for a permission that no longer exists
            }

            var permission = PermissionCatalog.Get(code);
            if (permission.IsPlatform != isPlatformUser)
            {
                return true;
            }

            return permission.FeatureCode is not null && !effectiveFeatures.Contains(permission.FeatureCode);
        });

        return result;
    }
}
