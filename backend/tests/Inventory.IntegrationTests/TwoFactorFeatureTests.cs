using System.Net;
using System.Net.Http.Json;
using Inventory.IntegrationTests.Support;
using static Inventory.IntegrationTests.Support.Api;

namespace Inventory.IntegrationTests;

/// <summary>The TWO_FACTOR feature: optional set-up for business users; turning it off never weakens an account.</summary>
public class TwoFactorFeatureTests(PostgresApi api)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Business_users_cannot_set_up_two_factor_while_the_feature_is_off()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        await SetFeatureAsync(api, tenant.Id, "TWO_FACTOR", enable: false);
        using var client = api.ClientWith(tenant.AdminToken);

        await client.PostAsync(U("/api/v1/auth/two-factor/setup"), null, Ct).ShouldFailAsync(HttpStatusCode.Forbidden, "feature_disabled");
        await client.PostAsJsonAsync(U("/api/v1/auth/two-factor/enable"), new { code = "123456", clientType = "mobile" }, Ct)
            .ShouldFailAsync(HttpStatusCode.Forbidden, "feature_disabled");

        // Optional: sign-in does not ask for a code.
        using var anonymous = api.CreateClient();
        (await LoginAsync(anonymous, tenant.AdminUserName, UserPassword)).GetProperty("accessToken").GetString().ShouldNotBeNullOrEmpty();
    }

    [Fact]
    public async Task Users_who_set_it_up_keep_entering_a_code_after_the_feature_is_turned_off()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        await SetFeatureAsync(api, tenant.Id, "TWO_FACTOR", enable: true);
        using var client = api.ClientWith(tenant.AdminToken);
        var setup = await ReadAsync(await client.PostAsync(U("/api/v1/auth/two-factor/setup"), null, Ct));
        var key = setup.GetProperty("sharedKey").GetString()!;
        await ReadAsync(await client.PostAsJsonAsync(U("/api/v1/auth/two-factor/enable"),
            new { code = Totp.Code(key, DateTimeOffset.UtcNow), clientType = "mobile" }, Ct));

        await SetFeatureAsync(api, tenant.Id, "TWO_FACTOR", enable: false);

        using var anonymous = api.CreateClient();
        await anonymous.PostAsJsonAsync(U("/api/v1/auth/login"), new { userName = tenant.AdminUserName, password = UserPassword, clientType = "mobile" }, Ct)
            .ShouldFailAsync(HttpStatusCode.Unauthorized, "two_factor_required");
        (await LoginAsync(anonymous, tenant.AdminUserName, UserPassword, Totp.Code(key, DateTimeOffset.UtcNow)))
            .GetProperty("accessToken").GetString().ShouldNotBeNullOrEmpty();
    }
}
