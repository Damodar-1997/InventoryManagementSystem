using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Inventory.IntegrationTests.Support;
using static Inventory.IntegrationTests.Support.Api;

namespace Inventory.IntegrationTests;

/// <summary>
/// The mobile app (Phase 9): only business users whose business has MOBILE_APP and who hold mobile.use may sign in,
/// and a mobile session stops working as soon as either is taken away. The web app is not affected.
/// </summary>
public class MobileAccessTests(PostgresApi api)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static Task<HttpResponseMessage> MobileSignInAsync(HttpClient client, string userName, string password, string? code = null) =>
        client.PostAsJsonAsync(U("/api/v1/auth/login"), new { userName, password, twoFactorCode = code, clientType = "mobile" }, Ct);

    [Fact]
    public async Task The_owner_signs_in_to_the_mobile_app_and_gets_a_refresh_token()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        using var anonymous = api.CreateClient();

        var tokens = await ReadAsync(await MobileSignInAsync(anonymous, tenant.AdminUserName, UserPassword));
        tokens.GetProperty("refreshToken").GetString().ShouldNotBeNullOrEmpty();

        using var mobile = api.ClientWith(tokens.GetProperty("accessToken").GetString());
        (await mobile.GetAsync(U("/api/v1/me/context"), Ct)).StatusCode.ShouldBe(HttpStatusCode.OK);

        var refreshed = await ReadAsync(await anonymous.PostAsJsonAsync(U("/api/v1/auth/refresh"),
            new { refreshToken = tokens.GetProperty("refreshToken").GetString(), clientType = "mobile" }, Ct));
        refreshed.GetProperty("accessToken").GetString().ShouldNotBeNullOrEmpty();
    }

    [Fact]
    public async Task The_super_admin_uses_the_mobile_app_with_the_authenticator_code_and_a_short_session()
    {
        api.RequireDatabase();
        using var anonymous = api.CreateClient();

        // Without the code the answer is the same as on the web.
        await MobileSignInAsync(anonymous, PostgresApi.SuperAdminUserName, PostgresApi.SuperAdminPassword)
            .ShouldFailAsync(HttpStatusCode.Unauthorized, "two_factor_required");
        var tokens = await ReadAsync(await MobileSignInAsync(anonymous, PostgresApi.SuperAdminUserName, PostgresApi.SuperAdminPassword, api.SuperAdminCode()));
        tokens.GetProperty("refreshToken").GetString().ShouldNotBeNullOrEmpty();

        // As short as a web session, not the 30 days a business phone gets.
        tokens.GetProperty("refreshTokenExpiresAt").GetDateTimeOffset().ShouldBeLessThan(DateTimeOffset.UtcNow.AddDays(15));

        using var mobile = api.ClientWith(tokens.GetProperty("accessToken").GetString());
        (await mobile.GetAsync(U("/api/v1/platform/dashboard"), Ct)).StatusCode.ShouldBe(HttpStatusCode.OK);
        (await mobile.GetAsync(U("/api/v1/products"), Ct)).StatusCode.ShouldBe(HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task A_role_without_mobile_use_signs_in_on_the_web_only()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        var userName = $"acct{Guid.NewGuid():N}"[..20];
        using var owner = api.ClientWith(tenant.AdminToken);
        await ReadAsync(await owner.PostAsJsonAsync(U("/api/v1/users"), new
        {
            fullName = "Accountant",
            userName,
            email = (string?)null,
            phone = (string?)null,
            temporaryPassword = TemporaryPassword,
            roles = new[] { "ACCOUNTANT" },
            branchIds = Array.Empty<Guid>(),
        }, Ct), HttpStatusCode.Created);
        await FirstSignInAsync(api, userName, TemporaryPassword);

        using var anonymous = api.CreateClient();
        await MobileSignInAsync(anonymous, userName, UserPassword).ShouldFailAsync(HttpStatusCode.Forbidden, "mobile_not_allowed");
        (await LoginAsync(anonymous, userName, UserPassword)).GetProperty("accessToken").GetString().ShouldNotBeNullOrEmpty();
    }

    [Fact]
    public async Task Switching_the_feature_off_stops_mobile_sessions_and_switching_it_on_brings_them_back()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        using var anonymous = api.CreateClient();
        var tokens = await ReadAsync(await MobileSignInAsync(anonymous, tenant.AdminUserName, UserPassword));
        var refreshToken = tokens.GetProperty("refreshToken").GetString();
        using var mobile = api.ClientWith(tokens.GetProperty("accessToken").GetString());
        using var web = api.ClientWith(tenant.AdminToken);

        await SetFeatureAsync(api, tenant.Id, "MOBILE_APP", enable: false);

        await mobile.GetAsync(U("/api/v1/me/context"), Ct).ShouldFailAsync(HttpStatusCode.Forbidden, "mobile_not_allowed");
        await anonymous.PostAsJsonAsync(U("/api/v1/auth/refresh"), new { refreshToken, clientType = "mobile" }, Ct)
            .ShouldFailAsync(HttpStatusCode.Forbidden, "mobile_not_allowed");
        await MobileSignInAsync(anonymous, tenant.AdminUserName, UserPassword).ShouldFailAsync(HttpStatusCode.Forbidden, "mobile_not_allowed");
        (await web.GetAsync(U("/api/v1/me/context"), Ct)).StatusCode.ShouldBe(HttpStatusCode.OK);

        // The app can still sign out while blocked.
        (await mobile.PostAsync(U("/api/v1/auth/logout"), null, Ct)).IsSuccessStatusCode.ShouldBeTrue();

        await SetFeatureAsync(api, tenant.Id, "MOBILE_APP", enable: true);
        var again = await ReadAsync(await MobileSignInAsync(anonymous, tenant.AdminUserName, UserPassword));
        using var mobileAgain = api.ClientWith(again.GetProperty("accessToken").GetString());
        var context = await ReadAsync(await mobileAgain.GetAsync(U("/api/v1/me/context"), Ct));
        context.GetProperty("permissions").EnumerateArray().Select(p => p.GetString()).ShouldContain("mobile.use");
    }

    [Fact]
    public async Task A_denied_mobile_use_permission_stops_the_users_mobile_session()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        var (userId, _) = await CreateUserAsync(api, tenant, "STAFF");
        using var owner = api.ClientWith(tenant.AdminToken);
        var detail = await ReadAsync(await owner.GetAsync(U($"/api/v1/users/{userId}"), Ct));
        var userName = detail.GetProperty("userName").GetString()!;

        using var anonymous = api.CreateClient();
        var tokens = await ReadAsync(await MobileSignInAsync(anonymous, userName, UserPassword));
        using var mobile = api.ClientWith(tokens.GetProperty("accessToken").GetString());
        (await mobile.GetAsync(U("/api/v1/me/context"), Ct)).StatusCode.ShouldBe(HttpStatusCode.OK);

        await ReadAsync(await owner.PutAsJsonAsync(U($"/api/v1/users/{userId}/permissions"),
            new { overrides = new[] { new { code = "mobile.use", isGranted = false } } }, Ct));

        await mobile.GetAsync(U("/api/v1/me/context"), Ct).ShouldFailAsync(HttpStatusCode.Forbidden, "mobile_not_allowed");
    }
}
