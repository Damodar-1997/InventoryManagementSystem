namespace Inventory.Domain.Authorization;

/// <summary>Why a role or permission change is refused.</summary>
public enum RoleAssignmentViolation
{
    None,

    /// <summary>A tenant user tried to assign a platform role or grant a platform permission.</summary>
    PlatformScope,

    /// <summary>The actor tried to grant something they do not hold themselves.</summary>
    ExceedsOwnPermissions,

    /// <summary>The change would leave the tenant without an active Tenant Admin.</summary>
    LastTenantAdmin,

    UnknownRole,
    UnknownPermission,
}

/// <summary>
/// Escalation rules for tenant user management (docs/design/03 §3.2): a Tenant Admin can assign only tenant
/// roles, cannot grant a permission they don't hold, and cannot remove the last Tenant Admin.
/// </summary>
public static class RoleAssignmentRules
{
    /// <summary>
    /// Checks that an actor holding <paramref name="actorPermissions"/> (effective) may give <paramref name="roleCode"/>
    /// to someone. Role permissions whose feature is off for the tenant are ignored: nobody can use them, so they
    /// grant nothing today, and the owner of a tenant without Batch Tracking can still assign Inventory Manager.
    /// </summary>
    public static RoleAssignmentViolation CanAssignRole(
        string roleCode,
        IReadOnlySet<string> actorPermissions,
        IReadOnlySet<string> effectiveFeatures)
    {
        ArgumentNullException.ThrowIfNull(actorPermissions);
        ArgumentNullException.ThrowIfNull(effectiveFeatures);
        var role = SystemRoles.All.FirstOrDefault(r => r.Code == roleCode);
        if (role is null)
        {
            return RoleAssignmentViolation.UnknownRole;
        }

        return role.IsPlatform ? RoleAssignmentViolation.PlatformScope : CanGrantAll(role.Permissions, actorPermissions, effectiveFeatures);
    }

    /// <summary>
    /// Checks that an actor may give a set of permissions at once: a business's own role (when it is assigned, created
    /// or changed). Unknown and platform permissions are refused; permissions of features that are off are ignored,
    /// as for the built-in roles; every other one must be held by the actor.
    /// </summary>
    public static RoleAssignmentViolation CanGrantAll(
        IEnumerable<string> permissions,
        IReadOnlySet<string> actorPermissions,
        IReadOnlySet<string> effectiveFeatures)
    {
        ArgumentNullException.ThrowIfNull(permissions);
        ArgumentNullException.ThrowIfNull(actorPermissions);
        ArgumentNullException.ThrowIfNull(effectiveFeatures);
        var usable = new List<string>();
        foreach (var code in permissions)
        {
            if (!PermissionCatalog.Contains(code))
            {
                return RoleAssignmentViolation.UnknownPermission;
            }

            var definition = PermissionCatalog.Get(code);
            if (definition.IsPlatform)
            {
                return RoleAssignmentViolation.PlatformScope;
            }

            if (definition.FeatureCode is null || effectiveFeatures.Contains(definition.FeatureCode))
            {
                usable.Add(code);
            }
        }

        return usable.All(actorPermissions.Contains)
            ? RoleAssignmentViolation.None
            : RoleAssignmentViolation.ExceedsOwnPermissions;
    }

    /// <summary>
    /// Checks that an actor may add a per-user override of <paramref name="permissionCode"/>. Granting requires holding
    /// the permission. Denying it is always allowed for tenant permissions (it only removes access).
    /// </summary>
    public static RoleAssignmentViolation CanOverridePermission(string permissionCode, bool grant, IReadOnlySet<string> actorPermissions)
    {
        ArgumentNullException.ThrowIfNull(actorPermissions);
        if (!PermissionCatalog.Contains(permissionCode))
        {
            return RoleAssignmentViolation.UnknownPermission;
        }

        if (PermissionCatalog.Get(permissionCode).IsPlatform)
        {
            return RoleAssignmentViolation.PlatformScope;
        }

        return !grant || actorPermissions.Contains(permissionCode)
            ? RoleAssignmentViolation.None
            : RoleAssignmentViolation.ExceedsOwnPermissions;
    }

    /// <summary>
    /// Checks a change that takes Tenant Admin away from a user (role removal, deactivation).
    /// <paramref name="activeTenantAdminsAfterChange"/> counts the tenant's active Tenant Admins once the change is applied.
    /// </summary>
    public static RoleAssignmentViolation CanRemoveTenantAdmin(int activeTenantAdminsAfterChange) =>
        activeTenantAdminsAfterChange >= 1 ? RoleAssignmentViolation.None : RoleAssignmentViolation.LastTenantAdmin;
}
