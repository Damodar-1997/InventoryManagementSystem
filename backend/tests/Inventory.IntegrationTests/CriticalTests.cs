using System.Net;
using System.Net.Http.Json;
using Inventory.IntegrationTests.Support;
using static Inventory.IntegrationTests.Support.Api;

namespace Inventory.IntegrationTests;

/// <summary>The Phase 1 exit criteria from the brief's critical test list (docs/design/07, Phase 1).</summary>
public class CriticalTests(PostgresApi api)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    // ---- #1 Tenant A cannot access Tenant B's data -------------------------------------------------------------

    [Fact]
    public async Task T01_tenant_cannot_read_or_change_another_tenants_users()
    {
        api.RequireDatabase();
        var a = await CreateTenantAsync(api);
        var b = await CreateTenantAsync(api);
        using var clientA = api.ClientWith(a.AdminToken);

        // Lookups by id return 404, not 403, so the other tenant's records are not even confirmed to exist.
        await clientA.GetAsync(U($"/api/v1/users/{b.AdminUserId}"), Ct).ShouldFailAsync(HttpStatusCode.NotFound, "not_found");
        await clientA.PutAsJsonAsync(U($"/api/v1/users/{b.AdminUserId}/roles"), new { roles = new[] { "STAFF" } }, Ct)
            .ShouldFailAsync(HttpStatusCode.NotFound, "not_found");
        await clientA.PostAsJsonAsync(U($"/api/v1/users/{b.AdminUserId}/reset-password"), new { temporaryPassword = TemporaryPassword }, Ct)
            .ShouldFailAsync(HttpStatusCode.NotFound, "not_found");
        await clientA.GetAsync(U($"/api/v1/users/{b.AdminUserId}/sessions"), Ct).ShouldFailAsync(HttpStatusCode.NotFound, "not_found");

        var users = await ReadAsync(await clientA.GetAsync(U("/api/v1/users?pageSize=100"), Ct));
        users.Items().Select(u => u.GetProperty("id").GetGuid()).ShouldNotContain(b.AdminUserId);
        users.Items().ShouldAllBe(u => u.GetProperty("id").GetGuid() != b.AdminUserId);
    }

    [Fact]
    public async Task T01_tenant_sees_only_its_own_context_settings_and_audit_log()
    {
        api.RequireDatabase();
        var a = await CreateTenantAsync(api);
        var b = await CreateTenantAsync(api);
        using var clientA = api.ClientWith(a.AdminToken);

        var me = await ReadAsync(await clientA.GetAsync(U("/api/v1/me/context"), Ct));
        me.GetProperty("tenant").GetProperty("id").GetGuid().ShouldBe(a.Id);

        // A tenant id smuggled into the query string is ignored: scoping comes from the token only.
        var audit = await ReadAsync(await clientA.GetAsync(U($"/api/v1/audit-logs?pageSize=100&tenantId={b.Id}"), Ct));
        audit.Items().ShouldNotBeEmpty();
        audit.Items().ShouldAllBe(e => e.GetProperty("tenantId").GetGuid() == a.Id);

        var settings = await ReadAsync(await clientA.GetAsync(U("/api/v1/settings/business"), Ct));
        settings.GetProperty("displayName").GetString().ShouldNotBe(b.Code);
    }

    [Fact]
    public async Task T01_tenant_admin_cannot_use_platform_endpoints_on_another_tenant()
    {
        api.RequireDatabase();
        var a = await CreateTenantAsync(api);
        var b = await CreateTenantAsync(api);
        using var clientA = api.ClientWith(a.AdminToken);

        await clientA.GetAsync(U($"/api/v1/platform/tenants/{b.Id}"), Ct).ShouldFailAsync(HttpStatusCode.Forbidden, "permission_denied");
        await clientA.GetAsync(U($"/api/v1/platform/tenants/{b.Id}/users"), Ct).ShouldFailAsync(HttpStatusCode.Forbidden, "permission_denied");
    }

    // ---- #2 Disabled features cannot be accessed through APIs --------------------------------------------------

    [Fact]
    public async Task T02_disabled_feature_endpoints_return_403_feature_disabled_even_for_the_owner()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api, planCode: "BASIC"); // BASIC has no Audit Logs viewer
        using var owner = api.ClientWith(tenant.AdminToken);

        await owner.GetAsync(U("/api/v1/audit-logs"), Ct).ShouldFailAsync(HttpStatusCode.Forbidden, "feature_disabled");

        await SetFeatureAsync(api, tenant.Id, "GST", enable: false);
        await owner.PutAsJsonAsync(U("/api/v1/settings/gst"), new { gstScheme = "regular", gstin = "27AAPFU0939F1ZV", pan = (string?)null, stateCode = (string?)null }, Ct)
            .ShouldFailAsync(HttpStatusCode.Forbidden, "feature_disabled");

        var me = await ReadAsync(await owner.GetAsync(U("/api/v1/me/context"), Ct));
        var enabled = me.GetProperty("enabledFeatures").EnumerateArray().Select(f => f.GetString()).ToList();
        enabled.ShouldNotContain("AUDIT_LOGS");
        enabled.ShouldNotContain("GST");
        me.GetProperty("permissions").EnumerateArray().Select(p => p.GetString()).ShouldNotContain("audit.view");
    }

    [Fact]
    public async Task T02_a_feature_whose_dependency_is_off_is_not_effective()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        using var platform = api.ClientWith(api.SuperAdminToken);

        // EXPIRY needs BATCH_TRACKING: switching EXPIRY on alone is refused with the missing requirement.
        await SetFeatureAsync(api, tenant.Id, "EXPIRY", enable: false, cascade: true);
        await SetFeatureAsync(api, tenant.Id, "BATCH_TRACKING", enable: false, cascade: true);
        await platform.PutAsJsonAsync(U($"/api/v1/platform/tenants/{tenant.Id}/features/EXPIRY"), new { enable = true }, Ct)
            .ShouldFailAsync(HttpStatusCode.UnprocessableEntity, "missing_dependencies");

        // Disabling a requirement while a dependent is on is refused unless cascading.
        await SetFeatureAsync(api, tenant.Id, "EXPIRY", enable: true, cascade: true);
        await platform.PutAsJsonAsync(U($"/api/v1/platform/tenants/{tenant.Id}/features/BATCH_TRACKING"), new { enable = false }, Ct)
            .ShouldFailAsync(HttpStatusCode.UnprocessableEntity, "has_dependents");

        // The core feature can never be switched off.
        await platform.PutAsJsonAsync(U($"/api/v1/platform/tenants/{tenant.Id}/features/PRODUCTS"), new { enable = false, cascadeDisable = true }, Ct)
            .ShouldFailAsync(HttpStatusCode.UnprocessableEntity, "core_feature");
    }

    // ---- #3 Tenant Admin cannot override Super Admin feature restrictions -------------------------------------

    [Fact]
    public async Task T03_tenant_admin_cannot_switch_features_or_plans_for_their_own_tenant()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api, planCode: "BASIC");
        using var owner = api.ClientWith(tenant.AdminToken);

        await owner.PutAsJsonAsync(U($"/api/v1/platform/tenants/{tenant.Id}/features/AUDIT_LOGS"), new { enable = true }, Ct)
            .ShouldFailAsync(HttpStatusCode.Forbidden, "permission_denied");
        await owner.PostAsJsonAsync(U($"/api/v1/platform/tenants/{tenant.Id}/plan"), new { planCode = "COMPLETE" }, Ct)
            .ShouldFailAsync(HttpStatusCode.Forbidden, "permission_denied");
        await owner.GetAsync(U($"/api/v1/platform/tenants/{tenant.Id}/features"), Ct)
            .ShouldFailAsync(HttpStatusCode.Forbidden, "permission_denied");

        // While the feature is off the owner doesn't hold its permissions either, so cannot hand them out.
        var (staffId, _) = await CreateUserAsync(api, tenant, "STAFF");
        var auditGrant = new { overrides = new[] { new { code = "audit.view", isGranted = true } } };
        await owner.PutAsJsonAsync(U($"/api/v1/users/{staffId}/permissions"), auditGrant, Ct)
            .ShouldFailAsync(HttpStatusCode.Forbidden, "exceeds_own_permissions");

        // A permission granted while the feature was on does not unlock it once the Super Admin switches it off.
        using var platform = api.ClientWith(api.SuperAdminToken);
        await ReadAsync(await platform.PutAsJsonAsync(U($"/api/v1/platform/tenants/{tenant.Id}/features/AUDIT_LOGS"), new { enable = true }, Ct));
        await ReadAsync(await owner.PutAsJsonAsync(U($"/api/v1/users/{staffId}/permissions"), auditGrant, Ct));
        await ReadAsync(await platform.PutAsJsonAsync(U($"/api/v1/platform/tenants/{tenant.Id}/features/AUDIT_LOGS"), new { enable = false }, Ct));

        var staff = await ReadAsync(await owner.GetAsync(U($"/api/v1/users/{staffId}"), Ct));
        staff.GetProperty("effectivePermissions").EnumerateArray().Select(p => p.GetString()).ShouldNotContain("audit.view");
        await owner.GetAsync(U("/api/v1/audit-logs"), Ct).ShouldFailAsync(HttpStatusCode.Forbidden, "feature_disabled");

        // The stored grant survives the switch-off, and the owner can still save the user's list unchanged.
        await ReadAsync(await owner.PutAsJsonAsync(U($"/api/v1/users/{staffId}/permissions"), auditGrant, Ct));
    }

    [Fact]
    public async Task T03_tenant_users_cannot_be_given_platform_roles_or_permissions()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        var (staffId, _) = await CreateUserAsync(api, tenant, "STAFF");
        using var owner = api.ClientWith(tenant.AdminToken);

        await owner.PutAsJsonAsync(U($"/api/v1/users/{staffId}/roles"), new { roles = new[] { "SUPER_ADMIN" } }, Ct)
            .ShouldFailAsync(HttpStatusCode.Forbidden, "platform_scope");
        await owner.PutAsJsonAsync(U($"/api/v1/users/{staffId}/permissions"),
                new { overrides = new[] { new { code = "platform.features.manage", isGranted = true } } }, Ct)
            .ShouldFailAsync(HttpStatusCode.Forbidden, "platform_scope");
    }

    // ---- #10 Unauthorized users cannot perform restricted operations ------------------------------------------

    [Fact]
    public async Task T10_staff_cannot_manage_users_or_settings()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        var (_, staffToken) = await CreateUserAsync(api, tenant, "STAFF");
        using var staff = api.ClientWith(staffToken);

        await staff.PostAsJsonAsync(U("/api/v1/users"), new
            {
                fullName = "Sneaky", userName = "sneaky" + Guid.NewGuid().ToString("N")[..6], temporaryPassword = TemporaryPassword, roles = new[] { "TENANT_ADMIN" },
            }, Ct)
            .ShouldFailAsync(HttpStatusCode.Forbidden, "permission_denied");
        await staff.PutAsJsonAsync(U($"/api/v1/users/{tenant.AdminUserId}/roles"), new { roles = new[] { "STAFF" } }, Ct)
            .ShouldFailAsync(HttpStatusCode.Forbidden, "permission_denied");
        await staff.PutAsJsonAsync(U("/api/v1/settings/business"), new { legalName = "X", displayName = "X" }, Ct)
            .ShouldFailAsync(HttpStatusCode.Forbidden, "permission_denied");
        await staff.GetAsync(U("/api/v1/audit-logs"), Ct).ShouldFailAsync(HttpStatusCode.Forbidden, "permission_denied");
    }

    [Fact]
    public async Task T10_an_explicit_deny_removes_a_role_permission()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        var (managerId, managerToken) = await CreateUserAsync(api, tenant, "MANAGER");
        using var owner = api.ClientWith(tenant.AdminToken);
        using var manager = api.ClientWith(managerToken);

        await ReadAsync(await manager.GetAsync(U("/api/v1/settings/business"), Ct));
        await ReadAsync(await owner.PutAsJsonAsync(U($"/api/v1/users/{managerId}/permissions"),
            new { overrides = new[] { new { code = "settings.view", isGranted = false } } }, Ct));

        // The change reaches the open session on its next request: the tenant's context version moved.
        await manager.GetAsync(U("/api/v1/settings/business"), Ct).ShouldFailAsync(HttpStatusCode.Forbidden, "permission_denied");
    }

    [Fact]
    public async Task T10_escalation_rules_hold()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        using var owner = api.ClientWith(tenant.AdminToken);

        // Nobody changes their own roles or status, so the last owner can never remove themselves
        // (the last-owner rule itself is covered by RoleAssignmentRulesTests).
        await owner.PutAsJsonAsync(U($"/api/v1/users/{tenant.AdminUserId}/roles"), new { roles = new[] { "STAFF" } }, Ct)
            .ShouldFailAsync(HttpStatusCode.UnprocessableEntity, "cannot_change_self");
        await owner.PostAsync(U($"/api/v1/users/{tenant.AdminUserId}/deactivate"), null, Ct)
            .ShouldFailAsync(HttpStatusCode.UnprocessableEntity, "cannot_change_self");

        // A manager cannot hand out the owner role: it holds permissions the manager does not.
        var (staffId, _) = await CreateUserAsync(api, tenant, "STAFF");
        var (managerId, managerToken) = await CreateUserAsync(api, tenant, "MANAGER");
        await ReadAsync(await owner.PutAsJsonAsync(U($"/api/v1/users/{managerId}/permissions"),
            new { overrides = new[] { new { code = "users.manage", isGranted = true } } }, Ct));
        using var manager = api.ClientWith(managerToken);
        await manager.PutAsJsonAsync(U($"/api/v1/users/{staffId}/roles"), new { roles = new[] { "TENANT_ADMIN" } }, Ct)
            .ShouldFailAsync(HttpStatusCode.Forbidden, "exceeds_own_permissions");

        // Deactivating a user ends their open sessions at once.
        var (secondOwnerId, secondOwnerToken) = await CreateUserAsync(api, tenant, "TENANT_ADMIN");
        _ = secondOwnerId;
        using var secondOwner = api.ClientWith(secondOwnerToken);
        await ReadAsync(await secondOwner.PostAsync(U($"/api/v1/users/{tenant.AdminUserId}/deactivate"), null, Ct));
        (await owner.GetAsync(U("/api/v1/me/context"), Ct)).StatusCode.ShouldBe(HttpStatusCode.Unauthorized);
    }

    // ---- #13 Disabling and re-enabling a feature preserves historical data -------------------------------------

    [Fact]
    public async Task T13_disable_then_enable_keeps_all_data()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api); // default plan STANDARD includes the Audit Logs viewer
        await CreateUserAsync(api, tenant, "STAFF");
        using var owner = api.ClientWith(tenant.AdminToken);

        var before = await ReadAsync(await owner.GetAsync(U("/api/v1/audit-logs?pageSize=100"), Ct));
        var idsBefore = before.Items().Select(e => e.GetProperty("id").GetGuid()).ToHashSet();
        idsBefore.ShouldNotBeEmpty();

        await SetFeatureAsync(api, tenant.Id, "AUDIT_LOGS", enable: false);
        await owner.GetAsync(U("/api/v1/audit-logs"), Ct).ShouldFailAsync(HttpStatusCode.Forbidden, "feature_disabled");

        await SetFeatureAsync(api, tenant.Id, "AUDIT_LOGS", enable: true);
        var after = await ReadAsync(await owner.GetAsync(U("/api/v1/audit-logs?pageSize=100"), Ct));
        var idsAfter = after.Items().Select(e => e.GetProperty("id").GetGuid()).ToHashSet();
        idsAfter.IsSupersetOf(idsBefore).ShouldBeTrue();

        // Both switches are in the feature history.
        using var platform = api.ClientWith(api.SuperAdminToken);
        var history = await ReadAsync(await platform.GetAsync(U($"/api/v1/platform/tenants/{tenant.Id}/features/history?featureCode=AUDIT_LOGS"), Ct));
        history.Items().Select(h => h.GetProperty("newStatus").GetBoolean()).Take(2).ShouldBe([true, false]);

        // Audit recording itself never stopped while the viewer was off: the feature changes are in the log.
        idsAfter.Count.ShouldBeGreaterThan(idsBefore.Count);
    }
}
