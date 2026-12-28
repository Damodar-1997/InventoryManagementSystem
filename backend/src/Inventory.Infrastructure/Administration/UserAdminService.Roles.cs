using Inventory.Application.Abstractions;
using Inventory.Application.Administration;
using Inventory.Domain.Authorization;
using Inventory.Domain.Features;
using Inventory.Infrastructure.Identity;
using Inventory.Shared;
using Inventory.Shared.Results;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Administration;

/// <summary>A business's own roles: the Owner makes them from the departments (feature areas) the business has (ADR 0018).</summary>
internal sealed partial class UserAdminService
{
    private const string CustomRolePrefix = "CUSTOM_";

    private static readonly Error BuiltInRole = Error.Rule(ErrorCodes.SystemRole, "Built-in roles cannot be changed or deleted. Copy one to make your own role.");

    public async Task<Result<RoleView>> CreateRoleAsync(SaveRoleRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var tenantId = RequireTenant();
        var checkedRequest = await CheckRoleAsync(request, editing: null, existing: null, cancellationToken).ConfigureAwait(false);
        if (checkedRequest.IsFailure)
        {
            return checkedRequest.Error!;
        }

        var (name, description, codes) = checkedRequest.Value;
        var now = clock.UtcNow;
        var role = new AppRole
        {
            Id = Ids.New(now),
            TenantId = tenantId,
            Code = CustomRolePrefix + Guid.NewGuid().ToString("N")[..10].ToUpperInvariant(),
            Name = name,
            NormalizedName = name.ToUpperInvariant(),
            Description = description,
            IsSystem = false,
            ConcurrencyStamp = Guid.NewGuid().ToString(),
        };
        db.Roles.Add(role);
        var ids = await PermissionIdsAsync(codes, cancellationToken).ConfigureAwait(false);
        db.RolePermissions.AddRange(ids.Values.Select(id => new RolePermission { RoleId = role.Id, PermissionId = id }));
        audit.Record(AuditActions.RoleCreated, "role", role.Id, newValues: new { role.Code, name, description, permissions = codes });
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return new RoleView(role.Code, name, description, false, codes, 0);
    }

    public async Task<Result<RoleView>> UpdateRoleAsync(string roleCode, SaveRoleRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var role = await FindRoleAsync(roleCode, cancellationToken).ConfigureAwait(false);
        if (role is null)
        {
            return Error.NotFound("Role");
        }

        if (role.IsSystem)
        {
            return BuiltInRole;
        }

        var before = await RolePermissionCodesAsync(role.Id, cancellationToken).ConfigureAwait(false);
        var checkedRequest = await CheckRoleAsync(request, role, before, cancellationToken).ConfigureAwait(false);
        if (checkedRequest.IsFailure)
        {
            return checkedRequest.Error!;
        }

        var (name, description, codes) = checkedRequest.Value;
        var oldValues = new { name = role.Name, description = role.Description, permissions = before };
        role.Name = name;
        role.NormalizedName = name.ToUpperInvariant();
        role.Description = description;

        var ids = await PermissionIdsAsync(codes.Union(before, StringComparer.Ordinal), cancellationToken).ConfigureAwait(false);
        var removed = before.Except(codes, StringComparer.Ordinal).Select(c => ids[c]).ToHashSet();
        var rows = await db.RolePermissions.Where(rp => rp.RoleId == role.Id).ToListAsync(cancellationToken).ConfigureAwait(false);
        db.RolePermissions.RemoveRange(rows.Where(rp => removed.Contains(rp.PermissionId)));
        db.RolePermissions.AddRange(codes.Except(before, StringComparer.Ordinal).Select(c => new RolePermission { RoleId = role.Id, PermissionId = ids[c] }));
        audit.Record(AuditActions.RoleUpdated, "role", role.Id, oldValues: oldValues, newValues: new { name, description, permissions = codes });
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);

        // Everyone with this role gets the new permissions at once.
        await BumpContextAsync(cancellationToken).ConfigureAwait(false);
        var userCount = await db.UserRoles.CountAsync(ur => ur.RoleId == role.Id, cancellationToken).ConfigureAwait(false);
        return new RoleView(role.Code, name, description, false, codes, userCount);
    }

    public async Task<Result> DeleteRoleAsync(string roleCode, CancellationToken cancellationToken)
    {
        var role = await FindRoleAsync(roleCode, cancellationToken).ConfigureAwait(false);
        if (role is null)
        {
            return Error.NotFound("Role");
        }

        if (role.IsSystem)
        {
            return BuiltInRole;
        }

        var holders = await db.UserRoles.CountAsync(ur => ur.RoleId == role.Id, cancellationToken).ConfigureAwait(false);
        if (holders > 0)
        {
            return Error.Conflict(ErrorCodes.RoleInUse, $"{holders} user(s) have this role. Give them another role first.");
        }

        // Kept, not removed: audit entries and history name the role.
        role.ArchivedAt = clock.UtcNow;
        audit.Record(AuditActions.RoleDeleted, "role", role.Id, oldValues: new { role.Code, role.Name });
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return Result.Success();
    }

    /// <summary>
    /// Checks a role's name and permissions. Permissions of features that are off are not shown to the Owner: the ones
    /// the role already had are kept as they were (turning a feature off never loses settings), and new ones are refused.
    /// </summary>
    private async Task<Result<(string Name, string? Description, IReadOnlyList<string> Codes)>> CheckRoleAsync(
        SaveRoleRequest request, AppRole? editing, IReadOnlyList<string>? existing, CancellationToken ct)
    {
        var name = (request.Name ?? string.Empty).Trim();
        if (name.Length is < 2 or > 100)
        {
            return Error.Validation("Give the role a name of 2 to 100 characters.", new Dictionary<string, object?> { ["field"] = "name" });
        }

        var description = string.IsNullOrWhiteSpace(request.Description) ? null : request.Description.Trim();
        if (description is { Length: > 300 })
        {
            return Error.Validation("The description can have at most 300 characters.", new Dictionary<string, object?> { ["field"] = "description" });
        }

        var tenantId = RequireTenant();
        var normalized = name.ToUpperInvariant();
        var editingId = editing?.Id;
        var taken = await db.Roles.AnyAsync(
            r => r.TenantId == tenantId && r.ArchivedAt == null && r.NormalizedName == normalized && r.Id != editingId, ct).ConfigureAwait(false);
        var builtInName = SystemRoles.TenantRoles.Any(r => string.Equals(r.Name, name, StringComparison.OrdinalIgnoreCase));
        if (taken || builtInName)
        {
            return Error.Conflict(ErrorCodes.DuplicateRole, $"There is already a role called {name}.");
        }

        var effectiveFeatures = await features.GetEffectiveAsync(tenantId, ct).ConfigureAwait(false);
        bool FeatureOn(string code) => PermissionCatalog.Get(code).FeatureCode is not { } f || effectiveFeatures.Contains(f);

        var requested = (request.Permissions ?? []).Where(c => !string.IsNullOrWhiteSpace(c)).Select(c => c.Trim().ToLowerInvariant()).Distinct(StringComparer.Ordinal).ToList();
        foreach (var code in requested)
        {
            if (!PermissionCatalog.Contains(code))
            {
                return Error.Validation($"There is no permission {code}.", new Dictionary<string, object?> { ["field"] = "permissions" });
            }

            if (PermissionCatalog.Get(code).IsPlatform)
            {
                return ToError(RoleAssignmentViolation.PlatformScope, code);
            }
        }

        var kept = (existing ?? []).Where(c => PermissionCatalog.Contains(c) && !FeatureOn(c)).ToList();
        foreach (var code in requested)
        {
            if (!FeatureOn(code) && !kept.Contains(code, StringComparer.Ordinal))
            {
                return Error.Rule(ErrorCodes.FeatureDisabled, $"{code} belongs to a part of the app your business has turned off.");
            }
        }

        var codes = requested.Union(kept, StringComparer.Ordinal).Order(StringComparer.Ordinal).ToList();
        if (!codes.Any(FeatureOn))
        {
            return Error.Validation("Choose at least one thing this role may do.", new Dictionary<string, object?> { ["field"] = "permissions" });
        }

        var actor = await permissions.GetEffectiveAsync(ct).ConfigureAwait(false);
        var violation = RoleAssignmentRules.CanGrantAll(codes, actor, effectiveFeatures);
        return violation == RoleAssignmentViolation.None ? (name, description, codes) : ToError(violation, name);
    }

    private Task<AppRole?> FindRoleAsync(string roleCode, CancellationToken ct)
    {
        var tenantId = RequireTenant();
        return db.Roles.FirstOrDefaultAsync(r => r.TenantId == tenantId && r.Code == roleCode && r.ArchivedAt == null, ct);
    }

    private async Task<IReadOnlyList<string>> RolePermissionCodesAsync(Guid roleId, CancellationToken ct) =>
        await db.RolePermissions.AsNoTracking().Where(rp => rp.RoleId == roleId)
            .Join(db.Permissions, rp => rp.PermissionId, p => p.Id, (_, p) => p.Code)
            .OrderBy(c => c).ToListAsync(ct).ConfigureAwait(false);

    private async Task<Dictionary<string, Guid>> PermissionIdsAsync(IEnumerable<string> codes, CancellationToken ct)
    {
        var list = codes.ToList();
        return await db.Permissions.AsNoTracking().Where(p => list.Contains(p.Code)).ToDictionaryAsync(p => p.Code, p => p.Id, StringComparer.Ordinal, ct).ConfigureAwait(false);
    }

    /// <summary>The department a permission belongs to: its feature's area, or General for permissions of no feature.</summary>
    private static string DepartmentOf(PermissionDefinition permission) =>
        permission.FeatureCode is { } feature ? FeatureCatalog.All.First(f => f.Code == feature).Module : "General";
}
