using Inventory.Domain.Authorization;
using Inventory.Domain.Features;
using static Inventory.Domain.Authorization.PermissionCodes;

namespace Inventory.Domain.Tests.Authorization;

public sealed class RoleAssignmentRulesTests
{
    private static readonly IReadOnlySet<string> AllFeatures =
        FeatureCatalog.Graph.Effective(FeatureCatalog.All.Select(f => f.Code));

    private static IReadOnlySet<string> Holding(IReadOnlySet<string> features, params string[] roles) =>
        EffectivePermissions.Resolve(roles.SelectMany(r => SystemRoles.Get(r).Permissions), [], features, isPlatformUser: false);

    [Fact]
    public void Owner_can_assign_every_tenant_role()
    {
        var owner = Holding(AllFeatures, SystemRoles.TenantAdmin);

        foreach (var role in SystemRoles.TenantRoles)
        {
            RoleAssignmentRules.CanAssignRole(role.Code, owner, AllFeatures).ShouldBe(RoleAssignmentViolation.None);
        }
    }

    [Fact]
    public void Nobody_in_a_tenant_can_assign_super_admin()
    {
        var owner = Holding(AllFeatures, SystemRoles.TenantAdmin);

        RoleAssignmentRules.CanAssignRole(SystemRoles.SuperAdmin, owner, AllFeatures).ShouldBe(RoleAssignmentViolation.PlatformScope);
    }

    [Fact]
    public void Manager_with_user_management_cannot_create_an_owner()
    {
        var manager = new HashSet<string>(Holding(AllFeatures, SystemRoles.Manager)) { UsersManage };

        RoleAssignmentRules.CanAssignRole(SystemRoles.TenantAdmin, manager, AllFeatures).ShouldBe(RoleAssignmentViolation.ExceedsOwnPermissions);
        RoleAssignmentRules.CanAssignRole(SystemRoles.Staff, manager, AllFeatures).ShouldBe(RoleAssignmentViolation.None);
    }

    [Fact]
    public void Permissions_of_disabled_features_do_not_block_an_assignment()
    {
        var basic = FeatureCatalog.Graph.Effective([FeatureCodes.Products, FeatureCodes.InventoryManagement]);
        var owner = Holding(basic, SystemRoles.TenantAdmin);

        owner.ShouldNotContain(InventoryBatchManage);
        RoleAssignmentRules.CanAssignRole(SystemRoles.InventoryManager, owner, basic).ShouldBe(RoleAssignmentViolation.None);
    }

    [Fact]
    public void Granting_needs_the_permission_but_denying_does_not()
    {
        var staff = Holding(AllFeatures, SystemRoles.Staff);

        RoleAssignmentRules.CanOverridePermission(SalesInvoiceCancel, grant: true, staff).ShouldBe(RoleAssignmentViolation.ExceedsOwnPermissions);
        RoleAssignmentRules.CanOverridePermission(SalesInvoiceCancel, grant: false, staff).ShouldBe(RoleAssignmentViolation.None);
        RoleAssignmentRules.CanOverridePermission(PlatformTenantsManage, grant: false, staff).ShouldBe(RoleAssignmentViolation.PlatformScope);
        RoleAssignmentRules.CanOverridePermission("no.such", grant: true, staff).ShouldBe(RoleAssignmentViolation.UnknownPermission);
    }

    [Fact]
    public void Last_tenant_admin_cannot_be_removed()
    {
        RoleAssignmentRules.CanRemoveTenantAdmin(0).ShouldBe(RoleAssignmentViolation.LastTenantAdmin);
        RoleAssignmentRules.CanRemoveTenantAdmin(1).ShouldBe(RoleAssignmentViolation.None);
    }
}
