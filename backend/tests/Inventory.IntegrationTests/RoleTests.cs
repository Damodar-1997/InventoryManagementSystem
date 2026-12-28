using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Inventory.IntegrationTests.Support;
using static Inventory.IntegrationTests.Support.Api;

namespace Inventory.IntegrationTests;

/// <summary>A business's own roles, made by the Owner from the departments the business has (ADR 0018).</summary>
public class RoleTests(PostgresApi api)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task The_owner_creates_a_role_gives_it_to_a_user_and_a_change_reaches_the_user_at_once()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        using var owner = api.ClientWith(tenant.AdminToken);

        var created = await ReadAsync(await owner.PostAsJsonAsync(U("/api/v1/roles"),
            new { name = "Packer", description = "Packs orders", permissions = new[] { "products.view", "inventory.view" } }, Ct), HttpStatusCode.Created);
        var code = created.GetProperty("code").GetString()!;
        code.ShouldStartWith("CUSTOM_");
        created.GetProperty("isSystem").GetBoolean().ShouldBeFalse();

        var role = (await RolesAsync(owner)).Single(r => r.GetProperty("code").GetString() == code);
        role.GetProperty("name").GetString().ShouldBe("Packer");
        role.GetProperty("description").GetString().ShouldBe("Packs orders");
        role.GetProperty("userCount").GetInt32().ShouldBe(0);

        var (_, token) = await CreateUserAsync(api, tenant, code);
        using var packer = api.ClientWith(token);
        var before = await PermissionsOfAsync(packer);
        before.ShouldContain("products.view");
        before.ShouldNotContain("inventory.stock_in");
        (await packer.GetAsync(U("/api/v1/customers"), Ct)).StatusCode.ShouldBe(HttpStatusCode.Forbidden);

        var updated = await ReadAsync(await owner.PutAsJsonAsync(U($"/api/v1/roles/{code}"),
            new { name = "Store packer", description = (string?)null, permissions = new[] { "products.view", "inventory.view", "inventory.stock_in" } }, Ct));
        updated.GetProperty("userCount").GetInt32().ShouldBe(1);
        (await PermissionsOfAsync(packer)).ShouldContain("inventory.stock_in");
        (await RolesAsync(owner)).Single(r => r.GetProperty("code").GetString() == code).GetProperty("name").GetString().ShouldBe("Store packer");
    }

    [Fact]
    public async Task Names_are_unique_built_in_roles_cannot_change_and_a_role_in_use_cannot_be_deleted()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        using var owner = api.ClientWith(tenant.AdminToken);
        var code = await CreateRoleAsync(owner, "Helper", "products.view");

        await owner.PostAsJsonAsync(U("/api/v1/roles"), new { name = "helper", permissions = new[] { "products.view" } }, Ct)
            .ShouldFailAsync(HttpStatusCode.Conflict, "duplicate_role");
        await owner.PostAsJsonAsync(U("/api/v1/roles"), new { name = "Manager", permissions = new[] { "products.view" } }, Ct)
            .ShouldFailAsync(HttpStatusCode.Conflict, "duplicate_role");
        await owner.PostAsJsonAsync(U("/api/v1/roles"), new { name = "Nothing", permissions = Array.Empty<string>() }, Ct)
            .ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");
        await owner.PostAsJsonAsync(U("/api/v1/roles"), new { name = "Sneaky", permissions = new[] { "platform.tenants.manage" } }, Ct)
            .ShouldFailAsync(HttpStatusCode.Forbidden, "platform_scope");

        // Renaming a role to its own name in another case is fine.
        (await owner.PutAsJsonAsync(U($"/api/v1/roles/{code}"), new { name = "HELPER", permissions = new[] { "products.view" } }, Ct)).StatusCode.ShouldBe(HttpStatusCode.OK);

        await owner.PutAsJsonAsync(U("/api/v1/roles/MANAGER"), new { name = "Manager", permissions = new[] { "products.view" } }, Ct)
            .ShouldFailAsync(HttpStatusCode.UnprocessableEntity, "system_role");
        await owner.DeleteAsync(U("/api/v1/roles/STAFF"), Ct).ShouldFailAsync(HttpStatusCode.UnprocessableEntity, "system_role");

        var (userId, _) = await CreateUserAsync(api, tenant, code);
        await owner.DeleteAsync(U($"/api/v1/roles/{code}"), Ct).ShouldFailAsync(HttpStatusCode.Conflict, "role_in_use");

        (await owner.PutAsJsonAsync(U($"/api/v1/users/{userId}/roles"), new { roles = new[] { "STAFF" } }, Ct)).EnsureSuccessStatusCode();
        (await owner.DeleteAsync(U($"/api/v1/roles/{code}"), Ct)).StatusCode.ShouldBe(HttpStatusCode.NoContent);
        (await RolesAsync(owner)).ShouldNotContain(r => r.GetProperty("code").GetString() == code);

        // A deleted role cannot be given any more, and its name is free again.
        await owner.PutAsJsonAsync(U($"/api/v1/users/{userId}/roles"), new { roles = new[] { code } }, Ct)
            .ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");
        await CreateRoleAsync(owner, "Helper", "products.view");
    }

    [Fact]
    public async Task Nobody_gives_more_than_they_have_and_other_businesses_never_see_the_role()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        using var owner = api.ClientWith(tenant.AdminToken);

        // A user who may manage users but not see money cannot make a role that sees money.
        var helperRole = await CreateRoleAsync(owner, "User helper", "users.view", "users.manage", "products.view");
        var (_, helperToken) = await CreateUserAsync(api, tenant, helperRole);
        using var helper = api.ClientWith(helperToken);
        await helper.PostAsJsonAsync(U("/api/v1/roles"), new { name = "Money", permissions = new[] { "finance.view" } }, Ct)
            .ShouldFailAsync(HttpStatusCode.Forbidden, "exceeds_own_permissions");
        var (staffId, staffToken) = await CreateUserAsync(api, tenant, "STAFF");
        await helper.PutAsJsonAsync(U($"/api/v1/users/{staffId}/roles"), new { roles = new[] { "STAFF", "TENANT_ADMIN" } }, Ct)
            .ShouldFailAsync(HttpStatusCode.Forbidden, "exceeds_own_permissions");

        // Staff (no users.manage) cannot make roles at all.
        using var staff = api.ClientWith(staffToken);
        (await staff.PostAsJsonAsync(U("/api/v1/roles"), new { name = "Mine", permissions = new[] { "products.view" } }, Ct)).StatusCode.ShouldBe(HttpStatusCode.Forbidden);

        // Another business: not listed, not changeable, not deletable, not assignable.
        var other = await CreateTenantAsync(api);
        using var otherOwner = api.ClientWith(other.AdminToken);
        (await RolesAsync(otherOwner)).ShouldNotContain(r => r.GetProperty("code").GetString() == helperRole);
        (await otherOwner.PutAsJsonAsync(U($"/api/v1/roles/{helperRole}"), new { name = "Taken", permissions = new[] { "products.view" } }, Ct)).StatusCode.ShouldBe(HttpStatusCode.NotFound);
        (await otherOwner.DeleteAsync(U($"/api/v1/roles/{helperRole}"), Ct)).StatusCode.ShouldBe(HttpStatusCode.NotFound);
        var (otherUser, _) = await CreateUserAsync(api, other, "STAFF");
        await otherOwner.PutAsJsonAsync(U($"/api/v1/users/{otherUser}/roles"), new { roles = new[] { helperRole } }, Ct)
            .ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");
    }

    [Fact]
    public async Task Departments_come_from_features_and_a_turned_off_feature_keeps_what_the_role_had()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        using var owner = api.ClientWith(tenant.AdminToken);

        var permissions = await ReadAsync(await owner.GetAsync(U("/api/v1/permissions"), Ct));
        var productsView = permissions.EnumerateArray().Single(p => p.GetProperty("code").GetString() == "products.view");
        productsView.GetProperty("department").GetString().ShouldBe("Catalog");
        productsView.GetProperty("isView").GetBoolean().ShouldBeTrue();
        var usersManage = permissions.EnumerateArray().Single(p => p.GetProperty("code").GetString() == "users.manage");
        usersManage.GetProperty("department").GetString().ShouldBe("General");
        usersManage.GetProperty("isView").GetBoolean().ShouldBeFalse();

        var code = await CreateRoleAsync(owner, "Expenses clerk", "products.view", "finance.expense.view");
        await SetFeatureAsync(api, tenant.Id, "EXPENSES", enable: false);

        // A new permission of a turned-off feature is refused ...
        await owner.PostAsJsonAsync(U("/api/v1/roles"), new { name = "Late", permissions = new[] { "finance.expense.manage" } }, Ct)
            .ShouldFailAsync(HttpStatusCode.UnprocessableEntity, "feature_disabled");

        // ... but saving the role without it (the page does not show it) keeps what the role had.
        var saved = await ReadAsync(await owner.PutAsJsonAsync(U($"/api/v1/roles/{code}"),
            new { name = "Expenses clerk", permissions = new[] { "products.view", "inventory.view" } }, Ct));
        saved.GetProperty("permissions").EnumerateArray().Select(p => p.GetString()).ShouldBe(["finance.expense.view", "inventory.view", "products.view"]);
    }

    private static async Task<string> CreateRoleAsync(HttpClient owner, string name, params string[] permissions)
    {
        var created = await ReadAsync(await owner.PostAsJsonAsync(U("/api/v1/roles"), new { name, permissions }, Ct), HttpStatusCode.Created);
        return created.GetProperty("code").GetString()!;
    }

    private static async Task<List<JsonElement>> RolesAsync(HttpClient client) =>
        (await ReadAsync(await client.GetAsync(U("/api/v1/roles"), Ct))).EnumerateArray().ToList();

    private static async Task<List<string>> PermissionsOfAsync(HttpClient client) =>
        (await ReadAsync(await client.GetAsync(U("/api/v1/me/context"), Ct))).GetProperty("permissions").EnumerateArray().Select(p => p.GetString()!).ToList();
}
