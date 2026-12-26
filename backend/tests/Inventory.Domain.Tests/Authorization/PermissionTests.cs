using Inventory.Domain.Authorization;
using Inventory.Domain.Features;
using static Inventory.Domain.Authorization.PermissionCodes;

namespace Inventory.Domain.Tests.Authorization;

public sealed class PermissionTests
{
    private static readonly IReadOnlySet<string> AllFeatures =
        FeatureCatalog.Graph.Effective(FeatureCatalog.All.Select(f => f.Code));

    [Fact]
    public void Catalogue_codes_are_unique_lowercase_dotted_and_reference_known_features()
    {
        PermissionCatalog.All.Select(p => p.Code).ShouldBeUnique();
        PermissionCatalog.All.ShouldAllBe(p => !p.Code.Any(char.IsUpper) && p.Code.Contains('.'));
        PermissionCatalog.ReferencesOnlyKnownFeatures(FeatureCatalog.Graph).ShouldBeTrue();
        PermissionCatalog.All.Where(p => p.IsPlatform).ShouldAllBe(p => p.Code.StartsWith("platform.") && p.FeatureCode == null);
    }

    [Fact]
    public void Every_role_uses_only_catalogue_permissions_of_its_scope()
    {
        foreach (var role in SystemRoles.All)
        {
            role.Permissions.ShouldAllBe(code => PermissionCatalog.Contains(code));
            role.Permissions.ShouldAllBe(code => PermissionCatalog.Get(code).IsPlatform == role.IsPlatform);
        }
    }

    [Fact]
    public void Role_matrix_matches_the_design_examples()
    {
        SystemRoles.Get(SystemRoles.TenantAdmin).Permissions.ShouldBe(PermissionCatalog.TenantCodes, ignoreOrder: true);

        var manager = SystemRoles.Get(SystemRoles.Manager).Permissions;
        manager.ShouldContain(SalesInvoiceCancel);
        manager.ShouldNotContain(UsersManage);
        manager.ShouldNotContain(SettingsManage);
        manager.ShouldNotContain(AuditView);

        SystemRoles.Get(SystemRoles.Staff).Permissions.ShouldContain(SalesInvoiceCreate);
        SystemRoles.Get(SystemRoles.Staff).Permissions.ShouldNotContain(SalesInvoiceCancel);
        SystemRoles.Get(SystemRoles.Accountant).Permissions.ShouldContain(PurchasesPaymentCreate);
        SystemRoles.Get(SystemRoles.BillingOperator).Permissions.ShouldContain(FinanceCashClose);
        SystemRoles.Get(SystemRoles.InventoryManager).Permissions.ShouldContain(InventoryTransfer);
    }

    [Fact]
    public void Effective_permissions_are_role_grants_plus_user_grants_minus_denies()
    {
        var result = EffectivePermissions.Resolve(
            [ProductsView, SalesInvoiceCreate],
            [new(SalesPriceOverride, true), new(SalesInvoiceCreate, false)],
            AllFeatures,
            isPlatformUser: false);

        result.ShouldBe([ProductsView, SalesPriceOverride], ignoreOrder: true);
    }

    [Fact]
    public void Permissions_of_disabled_features_are_removed_but_administration_permissions_stay()
    {
        var featuresWithoutSales = FeatureCatalog.Graph.Effective([FeatureCodes.Products]);

        var result = EffectivePermissions.Resolve(
            [ProductsView, SalesInvoiceCreate, UsersManage],
            [],
            featuresWithoutSales,
            isPlatformUser: false);

        result.ShouldBe([ProductsView, UsersManage], ignoreOrder: true);
    }

    [Fact]
    public void Tenant_users_never_hold_platform_permissions_and_vice_versa()
    {
        EffectivePermissions.Resolve([PlatformFeaturesManage, ProductsView], [new(PlatformTenantsManage, true)], AllFeatures, isPlatformUser: false)
            .ShouldBe([ProductsView]);

        EffectivePermissions.Resolve([PlatformFeaturesManage, ProductsView], [], AllFeatures, isPlatformUser: true)
            .ShouldBe([PlatformFeaturesManage]);
    }

    [Fact]
    public void Unknown_permission_codes_are_dropped()
    {
        EffectivePermissions.Resolve(["legacy.thing"], [], AllFeatures, false).ShouldBeEmpty();
    }
}
