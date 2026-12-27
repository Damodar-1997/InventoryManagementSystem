using Inventory.Domain.Authorization;
using Inventory.Domain.Features;
using Inventory.Infrastructure.Identity;
using Inventory.Shared;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace Inventory.Infrastructure.Persistence;

/// <summary>
/// Makes the database catalogue match the code on every start (idempotent): features and their dependencies,
/// permissions, the SUPER_ADMIN role, and the seeded plans (created once; afterwards plans are Super Admin data).
/// A permission added by a later release is granted to every tenant's system role whose defaults include it,
/// so existing tenants get new screens without a manual step. Runs in system scope (platform connection).
/// </summary>
internal sealed partial class CatalogSynchronizer(InventoryDbContext db, IClock clock, ILogger<CatalogSynchronizer> logger)
{
    public async Task SyncAsync(CancellationToken cancellationToken)
    {
        var features = await SyncFeaturesAsync(cancellationToken).ConfigureAwait(false);
        await SyncDependenciesAsync(features, cancellationToken).ConfigureAwait(false);
        var newPermissions = await SyncPermissionsAsync(features, cancellationToken).ConfigureAwait(false);
        await SyncSuperAdminRoleAsync(cancellationToken).ConfigureAwait(false);
        await GrantNewPermissionsToTenantRolesAsync(newPermissions, cancellationToken).ConfigureAwait(false);
        await SeedPlansAsync(features, cancellationToken).ConfigureAwait(false);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
    }

    private async Task<Dictionary<string, Feature>> SyncFeaturesAsync(CancellationToken ct)
    {
        var existing = await db.FeatureSet.ToDictionaryAsync(f => f.Code, StringComparer.Ordinal, ct).ConfigureAwait(false);
        foreach (var definition in FeatureCatalog.All)
        {
            if (existing.TryGetValue(definition.Code, out var feature))
            {
                feature.SyncWith(definition);
            }
            else
            {
                feature = Feature.Create(definition);
                db.FeatureSet.Add(feature);
                existing[definition.Code] = feature;
                LogFeatureAdded(definition.Code);
            }
        }

        foreach (var retired in existing.Values.Where(f => !FeatureCatalog.Graph.Contains(f.Code)))
        {
            retired.Retire();
        }

        return existing;
    }

    private async Task SyncDependenciesAsync(Dictionary<string, Feature> features, CancellationToken ct)
    {
        var wanted = FeatureCatalog.All
            .SelectMany(d => d.RequiresAll.SelectMany((group, index) => group.Select(required =>
                (FeatureId: features[d.Code].Id, GroupNo: (short)(index + 1), RequiredId: features[required].Id))))
            .ToHashSet();

        var current = await db.FeatureDependencySet.ToListAsync(ct).ConfigureAwait(false);
        foreach (var row in current.Where(r => !wanted.Contains((r.FeatureId, r.GroupNo, r.RequiredFeatureId))))
        {
            db.FeatureDependencySet.Remove(row);
        }

        var present = current.Select(r => (r.FeatureId, r.GroupNo, r.RequiredFeatureId)).ToHashSet();
        foreach (var (featureId, groupNo, requiredId) in wanted.Where(w => !present.Contains(w)))
        {
            db.FeatureDependencySet.Add(FeatureDependency.Create(featureId, groupNo, requiredId));
        }
    }

    private async Task<List<string>> SyncPermissionsAsync(Dictionary<string, Feature> features, CancellationToken ct)
    {
        var existing = await db.Permissions.ToDictionaryAsync(p => p.Code, StringComparer.Ordinal, ct).ConfigureAwait(false);
        var added = new List<string>();
        foreach (var definition in PermissionCatalog.All)
        {
            var featureId = definition.FeatureCode is null ? (Guid?)null : features[definition.FeatureCode].Id;
            if (existing.TryGetValue(definition.Code, out var permission))
            {
                permission.FeatureId = featureId;
                permission.Description = definition.Description;
                permission.IsPlatform = definition.IsPlatform;
            }
            else
            {
                permission = new Permission
                {
                    Id = Ids.New(),
                    Code = definition.Code,
                    FeatureId = featureId,
                    Description = definition.Description,
                    IsPlatform = definition.IsPlatform,
                };
                db.Permissions.Add(permission);
                existing[definition.Code] = permission;
                added.Add(definition.Code);
            }
        }

        // Make new rows visible to the role queries below.
        await db.SaveChangesAsync(ct).ConfigureAwait(false);
        return added;
    }

    private async Task SyncSuperAdminRoleAsync(CancellationToken ct)
    {
        var definition = SystemRoles.SuperAdminRole;
        var role = await db.Roles.FirstOrDefaultAsync(r => r.TenantId == null && r.Code == definition.Code, ct).ConfigureAwait(false);
        if (role is null)
        {
            role = new AppRole
            {
                Id = Ids.New(),
                Code = definition.Code,
                Name = definition.Name,
                NormalizedName = definition.Code,
                IsSystem = true,
                ConcurrencyStamp = Guid.NewGuid().ToString(),
            };
            db.Roles.Add(role);
        }

        var granted = await db.RolePermissions.Where(rp => rp.RoleId == role.Id).Select(rp => rp.PermissionId).ToListAsync(ct).ConfigureAwait(false);
        var wanted = await db.Permissions.Where(p => definition.Permissions.Contains(p.Code)).Select(p => p.Id).ToListAsync(ct).ConfigureAwait(false);
        foreach (var permissionId in wanted.Except(granted))
        {
            db.RolePermissions.Add(new RolePermission { RoleId = role.Id, PermissionId = permissionId });
        }
    }

    private async Task GrantNewPermissionsToTenantRolesAsync(List<string> newPermissions, CancellationToken ct)
    {
        if (newPermissions.Count == 0)
        {
            return;
        }

        var permissionIds = await db.Permissions.Where(p => newPermissions.Contains(p.Code)).ToDictionaryAsync(p => p.Code, p => p.Id, ct).ConfigureAwait(false);
        var tenantRoles = await db.Roles.Where(r => r.TenantId != null && r.IsSystem).ToListAsync(ct).ConfigureAwait(false);
        foreach (var role in tenantRoles)
        {
            var defaults = SystemRoles.TenantRoles.FirstOrDefault(r => r.Code == role.Code)?.Permissions;
            if (defaults is null)
            {
                continue;
            }

            foreach (var code in newPermissions.Where(defaults.Contains))
            {
                db.RolePermissions.Add(new RolePermission { RoleId = role.Id, PermissionId = permissionIds[code] });
            }
        }

        // Older permissions that became defaults of a role together with one of the new ones.
        var later = SystemRoles.LaterDefaults.Where(d => newPermissions.Contains(d.WithPermission)).ToList();
        if (later.Count > 0)
        {
            var codes = later.Select(d => d.Permission).Distinct().ToList();
            var ids = await db.Permissions.Where(p => codes.Contains(p.Code)).ToDictionaryAsync(p => p.Code, p => p.Id, ct).ConfigureAwait(false);
            var roleIds = tenantRoles.Select(r => r.Id).ToList();
            var held = (await db.RolePermissions.Where(rp => roleIds.Contains(rp.RoleId)).Select(rp => new { rp.RoleId, rp.PermissionId })
                .ToListAsync(ct).ConfigureAwait(false)).Select(x => (x.RoleId, x.PermissionId)).ToHashSet();
            foreach (var role in tenantRoles)
            {
                foreach (var code in later.Where(d => d.Role == role.Code).Select(d => d.Permission).Distinct())
                {
                    if (ids.TryGetValue(code, out var permissionId) && held.Add((role.Id, permissionId)))
                    {
                        db.RolePermissions.Add(new RolePermission { RoleId = role.Id, PermissionId = permissionId });
                    }
                }
            }
        }

        LogPermissionsGranted(newPermissions.Count, tenantRoles.Count);
    }

    private async Task SeedPlansAsync(Dictionary<string, Feature> features, CancellationToken ct)
    {
        if (await db.FeaturePlanSet.AnyAsync(ct).ConfigureAwait(false))
        {
            return;
        }

        var now = clock.UtcNow;
        foreach (var definition in FeaturePlanCatalog.All)
        {
            var plan = FeaturePlan.Create(definition.Code, definition.Name, definition.Description, definition.IsDefault, now);
            db.FeaturePlanSet.Add(plan);
            foreach (var feature in FeatureCatalog.All)
            {
                db.PlanFeatureSet.Add(PlanFeature.Create(plan.Id, features[feature.Code].Id, definition.Features.Contains(feature.Code)));
            }
        }
    }

    [LoggerMessage(Level = LogLevel.Information, Message = "Feature {FeatureCode} added to the catalogue")]
    private partial void LogFeatureAdded(string featureCode);

    [LoggerMessage(Level = LogLevel.Information, Message = "Granted {PermissionCount} new permissions to {RoleCount} tenant system roles")]
    private partial void LogPermissionsGranted(int permissionCount, int roleCount);
}
