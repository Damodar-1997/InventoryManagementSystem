using System.Net;
using System.Net.Http.Json;
using Inventory.IntegrationTests.Support;
using static Inventory.IntegrationTests.Support.Api;

namespace Inventory.IntegrationTests;

/// <summary>Sign-in, refresh rotation, lockout, tenant lifecycle and the Super Admin two-factor requirement.</summary>
public class AuthFlowTests(PostgresApi api)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Refresh_rotates_and_reuse_of_an_old_token_ends_the_session()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        using var client = api.CreateClient();
        var login = await MobileLoginAsync(client, tenant.AdminUserName, UserPassword);
        var first = login.GetProperty("refreshToken").GetString()!;

        var rotated = await ReadAsync(await client.PostAsJsonAsync(U("/api/v1/auth/refresh"), new { refreshToken = first, clientType = "mobile" }, Ct));
        var second = rotated.GetProperty("refreshToken").GetString()!;
        second.ShouldNotBe(first);

        // Replaying the rotated token is treated as theft: the whole family is revoked, the newer token too.
        await client.PostAsJsonAsync(U("/api/v1/auth/refresh"), new { refreshToken = first, clientType = "mobile" }, Ct)
            .ShouldFailAsync(HttpStatusCode.Unauthorized, "invalid_refresh_token");
        await client.PostAsJsonAsync(U("/api/v1/auth/refresh"), new { refreshToken = second, clientType = "mobile" }, Ct)
            .ShouldFailAsync(HttpStatusCode.Unauthorized, "invalid_refresh_token");

        using var stale = api.ClientWith(rotated.GetProperty("accessToken").GetString());
        (await stale.GetAsync(U("/api/v1/me/context"), Ct)).StatusCode.ShouldBe(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task Web_sign_in_puts_the_refresh_token_only_in_a_strict_http_only_cookie()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        using var client = api.CreateClient();

        var response = await client.PostAsJsonAsync(U("/api/v1/auth/login"), new { userName = tenant.AdminUserName, password = UserPassword, clientType = "web" }, Ct);
        var body = await ReadAsync(response);

        body.GetProperty("refreshToken").ValueKind.ShouldBe(System.Text.Json.JsonValueKind.Null);
        var cookie = response.Headers.GetValues("Set-Cookie").Single(c => c.StartsWith("ims_refresh=", StringComparison.Ordinal)).ToLowerInvariant();
        cookie.ShouldContain("httponly");
        cookie.ShouldContain("secure");
        cookie.ShouldContain("samesite=strict");
        cookie.ShouldContain("path=/api/v1/auth");
        cookie.ShouldContain("expires=");

        // "Remember me" off: the same cookie, but it ends when the browser closes.
        using var shared = new HttpRequestMessage(HttpMethod.Post, U("/api/v1/auth/login")) { Content = JsonContent.Create(new { userName = tenant.AdminUserName, password = UserPassword, clientType = "web" }) };
        shared.Headers.Add("X-Remember-Me", "no");
        var forget = await client.SendAsync(shared, Ct);
        await ReadAsync(forget);
        var sessionCookie = forget.Headers.GetValues("Set-Cookie").Single(c => c.StartsWith("ims_refresh=", StringComparison.Ordinal)).ToLowerInvariant();
        sessionCookie.ShouldContain("httponly");
        sessionCookie.ShouldNotContain("expires=");
    }

    [Fact]
    public async Task Logout_ends_the_session()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        using var owner = api.ClientWith(tenant.AdminToken);

        (await owner.PostAsync(U("/api/v1/auth/logout"), null, Ct)).StatusCode.ShouldBe(HttpStatusCode.NoContent);

        (await owner.GetAsync(U("/api/v1/me/context"), Ct)).StatusCode.ShouldBe(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task Five_wrong_passwords_lock_the_account()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        using var client = api.CreateClient();
        for (var i = 0; i < 4; i++)
        {
            await client.PostAsJsonAsync(U("/api/v1/auth/login"), new { userName = tenant.AdminUserName, password = "wrong-password-1", clientType = "mobile" }, Ct)
                .ShouldFailAsync(HttpStatusCode.Unauthorized, "invalid_credentials");
        }

        await client.PostAsJsonAsync(U("/api/v1/auth/login"), new { userName = tenant.AdminUserName, password = "wrong-password-1", clientType = "mobile" }, Ct)
            .ShouldFailAsync(HttpStatusCode.TooManyRequests, "locked_out");

        // Even the right password is refused while locked.
        await client.PostAsJsonAsync(U("/api/v1/auth/login"), new { userName = tenant.AdminUserName, password = UserPassword, clientType = "mobile" }, Ct)
            .ShouldFailAsync(HttpStatusCode.TooManyRequests, "locked_out");
    }

    [Fact]
    public async Task Unknown_users_and_wrong_passwords_get_the_same_answer()
    {
        api.RequireDatabase();
        using var client = api.CreateClient();

        await client.PostAsJsonAsync(U("/api/v1/auth/login"), new { userName = "nobody-" + Guid.NewGuid().ToString("N"), password = "whatever-123", clientType = "mobile" }, Ct)
            .ShouldFailAsync(HttpStatusCode.Unauthorized, "invalid_credentials");
    }

    [Fact]
    public async Task Suspending_a_tenant_blocks_its_users_immediately_and_reactivation_restores_access()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        using var owner = api.ClientWith(tenant.AdminToken);
        using var platform = api.ClientWith(api.SuperAdminToken);
        await ReadAsync(await owner.GetAsync(U("/api/v1/users"), Ct));

        await ReadAsync(await platform.PostAsJsonAsync(U($"/api/v1/platform/tenants/{tenant.Id}/status"), new { status = "suspended", reason = "test" }, Ct));
        await owner.GetAsync(U("/api/v1/users"), Ct).ShouldFailAsync(HttpStatusCode.Forbidden, "tenant_inactive");
        using var client = api.CreateClient();
        await client.PostAsJsonAsync(U("/api/v1/auth/login"), new { userName = tenant.AdminUserName, password = UserPassword, clientType = "mobile" }, Ct)
            .ShouldFailAsync(HttpStatusCode.Forbidden, "tenant_inactive");

        await ReadAsync(await platform.PostAsJsonAsync(U($"/api/v1/platform/tenants/{tenant.Id}/status"), new { status = "active" }, Ct));
        await ReadAsync(await owner.GetAsync(U("/api/v1/users"), Ct));
    }

    [Fact]
    public async Task The_super_admin_sets_the_business_type_and_the_business_gets_its_words_and_starting_units()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        using var owner = api.ClientWith(tenant.AdminToken);
        using var platform = api.ClientWith(api.SuperAdminToken);
        var before = await ReadAsync(await owner.GetAsync(U("/api/v1/me/context"), Ct));
        before.GetProperty("tenant").GetProperty("businessType").GetString().ShouldBe("general");

        var detail = await ReadAsync(await platform.PutAsJsonAsync(U($"/api/v1/platform/tenants/{tenant.Id}/business-type"), new { businessType = "food" }, Ct));
        detail.GetProperty("businessType").GetString().ShouldBe("food");

        var after = await ReadAsync(await owner.GetAsync(U("/api/v1/me/context"), Ct));
        after.GetProperty("tenant").GetProperty("businessType").GetString().ShouldBe("food");
        after.GetProperty("contextVersion").GetInt64().ShouldBeGreaterThan(before.GetProperty("contextVersion").GetInt64());
        (await CatalogTests.UnitsAsync(owner)).ShouldContainKey("PLT");
        var categories = await ReadAsync(await owner.GetAsync(U("/api/v1/categories"), Ct));
        categories.EnumerateArray().Select(c => c.GetProperty("name").GetString()).ShouldContain("Starters");

        // Only the app owner sets it, and only to a known type.
        await owner.PutAsJsonAsync(U($"/api/v1/platform/tenants/{tenant.Id}/business-type"), new { businessType = "grocery" }, Ct)
            .ShouldFailAsync(HttpStatusCode.Forbidden, "permission_denied");
        (await platform.PutAsJsonAsync(U($"/api/v1/platform/tenants/{tenant.Id}/business-type"), new { businessType = "bakery" }, Ct))
            .StatusCode.ShouldBe(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Self_registered_business_waits_for_approval()
    {
        api.RequireDatabase();
        var suffix = Guid.NewGuid().ToString("N")[..8];
        using var client = api.CreateClient();
        var registered = await ReadAsync(await client.PostAsJsonAsync(U("/api/v1/registration"), new
        {
            businessName = "New Shop " + suffix,
            tenantCode = "NEW-" + suffix.ToUpperInvariant(),
            admin = new { fullName = "New Owner", userName = "new" + suffix, password = UserPassword },
        }, Ct), HttpStatusCode.Accepted);
        registered.GetProperty("status").GetString().ShouldBe("pending");

        await client.PostAsJsonAsync(U("/api/v1/auth/login"), new { userName = "new" + suffix, password = UserPassword, clientType = "mobile" }, Ct)
            .ShouldFailAsync(HttpStatusCode.Forbidden, "tenant_inactive");

        using var platform = api.ClientWith(api.SuperAdminToken);
        await ReadAsync(await platform.PostAsJsonAsync(U($"/api/v1/platform/tenants/{registered.GetProperty("tenantId").GetGuid()}/status"), new { status = "active" }, Ct));
        await LoginAsync(client, "new" + suffix, UserPassword);
    }

    [Fact]
    public async Task Super_admin_needs_the_authenticator_code()
    {
        api.RequireDatabase();
        using var client = api.CreateClient();

        await client.PostAsJsonAsync(U("/api/v1/auth/login"), new { userName = PostgresApi.SuperAdminUserName, password = PostgresApi.SuperAdminPassword, clientType = "web" }, Ct)
            .ShouldFailAsync(HttpStatusCode.Unauthorized, "two_factor_required");
        await client.PostAsJsonAsync(U("/api/v1/auth/login"), new { userName = PostgresApi.SuperAdminUserName, password = PostgresApi.SuperAdminPassword, twoFactorCode = "000000", clientType = "web" }, Ct)
            .ShouldFailAsync(HttpStatusCode.Unauthorized, "invalid_two_factor_code");

        var token = await api.SuperAdminSignInAsync();
        using var platform = api.ClientWith(token);
        var me = await ReadAsync(await platform.GetAsync(U("/api/v1/me/context"), Ct));
        me.GetProperty("user").GetProperty("isPlatformAdmin").GetBoolean().ShouldBeTrue();
        me.GetProperty("permissions").EnumerateArray().Select(p => p.GetString()).ShouldContain("platform.features.manage");
    }

    [Fact]
    public async Task A_temporary_password_only_allows_changing_it()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        using var owner = api.ClientWith(tenant.AdminToken);
        var userName = "temp" + Guid.NewGuid().ToString("N")[..10];
        await ReadAsync(await owner.PostAsJsonAsync(U("/api/v1/users"), new { fullName = "Temp", userName, temporaryPassword = TemporaryPassword, roles = new[] { "STAFF" } }, Ct), HttpStatusCode.Created);

        using var client = api.CreateClient();
        var limited = await LoginAsync(client, userName, TemporaryPassword);
        using var limitedClient = api.ClientWith(limited.GetProperty("accessToken").GetString());
        await limitedClient.GetAsync(U("/api/v1/me/context"), Ct).ShouldFailAsync(HttpStatusCode.Forbidden, "password_change_required");
    }
}
