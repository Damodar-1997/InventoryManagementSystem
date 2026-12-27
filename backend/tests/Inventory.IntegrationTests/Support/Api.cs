using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace Inventory.IntegrationTests.Support;

/// <summary>A tenant created for one test, with a signed-in owner.</summary>
internal sealed record TestTenant(Guid Id, string Code, string AdminUserName, Guid AdminUserId, string AdminToken);

/// <summary>Small HTTP helpers. Bodies are read as JSON documents so tests check the wire format, not shared DTOs.</summary>
internal static class Api
{
    internal const string UserPassword = "user-pass-789x";
    internal const string TemporaryPassword = "temporary-123x";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    public static Uri U(string path) => new(path, UriKind.Relative);

    public static async Task<JsonElement> ReadAsync(HttpResponseMessage response, HttpStatusCode expected = HttpStatusCode.OK)
    {
        var text = await response.Content.ReadAsStringAsync(Ct);
        if (response.StatusCode != expected)
        {
            throw new ShouldAssertException($"Expected {(int)expected} {expected} but got {(int)response.StatusCode} {response.StatusCode}: {text}");
        }

        return string.IsNullOrEmpty(text) ? default : JsonDocument.Parse(text).RootElement.Clone();
    }

    /// <summary>Asserts a problem response with the given status and machine-readable code.</summary>
    public static async Task ShouldFailAsync(this Task<HttpResponseMessage> call, HttpStatusCode status, string code)
    {
        var problem = await ReadAsync(await call, status);
        problem.GetProperty("code").GetString().ShouldBe(code);
    }

    public static async Task<JsonElement> LoginAsync(HttpClient client, string userName, string password, string? code = null) =>
        await ReadAsync(await client.PostAsJsonAsync(U("/api/v1/auth/login"), new { userName, password, twoFactorCode = code, clientType = "web" }, Ct));

    /// <summary>Signs in as the mobile app, which gets the refresh token in the body (the web gets a cookie).</summary>
    public static async Task<JsonElement> MobileLoginAsync(HttpClient client, string userName, string password) =>
        await ReadAsync(await client.PostAsJsonAsync(U("/api/v1/auth/login"), new { userName, password, clientType = "mobile" }, Ct));

    /// <summary>Signs in a user whose password is temporary: the limited token can only change it.</summary>
    public static async Task<string> FirstSignInAsync(PostgresApi api, string userName, string temporaryPassword)
    {
        using var client = api.CreateClient();
        var first = await LoginAsync(client, userName, temporaryPassword);
        first.GetProperty("requires").GetString().ShouldBe("password_change");

        using var limited = api.ClientWith(first.GetProperty("accessToken").GetString());
        var changed = await ReadAsync(await limited.PostAsJsonAsync(U("/api/v1/auth/change-password"),
            new { currentPassword = temporaryPassword, newPassword = UserPassword, clientType = "web" }, Ct));
        return changed.GetProperty("accessToken").GetString()!;
    }

    public static async Task<TestTenant> CreateTenantAsync(PostgresApi api, string? planCode = null)
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var code = $"T-{suffix}";
        var adminUserName = $"owner{suffix.ToLowerInvariant()}";
        using var platform = api.ClientWith(api.SuperAdminToken);
        var tenant = await ReadAsync(await platform.PostAsJsonAsync(U("/api/v1/platform/tenants"), new
        {
            tenantCode = code,
            legalName = $"Shop {suffix} Pvt Ltd",
            displayName = $"Shop {suffix}",
            planCode,
            admin = new { fullName = "Owner " + suffix, userName = adminUserName, email = (string?)null, phone = (string?)null, password = TemporaryPassword },
        }, Ct), HttpStatusCode.Created);

        var token = await FirstSignInAsync(api, adminUserName, TemporaryPassword);
        using var owner = api.ClientWith(token);
        var me = await ReadAsync(await owner.GetAsync(U("/api/v1/me/context"), Ct));
        return new TestTenant(
            tenant.GetProperty("id").GetGuid(),
            code,
            adminUserName,
            me.GetProperty("user").GetProperty("id").GetGuid(),
            token);
    }

    /// <summary>The owner creates a user with the given roles; returns the user id and a signed-in token.</summary>
    public static async Task<(Guid Id, string Token)> CreateUserAsync(PostgresApi api, TestTenant tenant, params string[] roles) =>
        await CreateUserAsync(api, tenant, [], roles);

    public static async Task<(Guid Id, string Token)> CreateUserAsync(PostgresApi api, TestTenant tenant, Guid[] branchIds, params string[] roles)
    {
        var userName = $"user{Guid.NewGuid():N}"[..20];
        using var owner = api.ClientWith(tenant.AdminToken);
        var user = await ReadAsync(await owner.PostAsJsonAsync(U("/api/v1/users"), new
        {
            fullName = "Staff " + userName,
            userName,
            email = (string?)null,
            phone = (string?)null,
            temporaryPassword = TemporaryPassword,
            roles,
            branchIds,
        }, Ct), HttpStatusCode.Created);
        return (user.GetProperty("id").GetGuid(), await FirstSignInAsync(api, userName, TemporaryPassword));
    }

    /// <summary>Takes permissions away from one user (user overrides), e.g. inventory.all_branches to keep them to their branches.</summary>
    public static async Task DenyAsync(PostgresApi api, TestTenant tenant, Guid userId, params string[] permissions)
    {
        using var owner = api.ClientWith(tenant.AdminToken);
        (await owner.PutAsJsonAsync(U($"/api/v1/users/{userId}/permissions"),
            new { overrides = permissions.Select(code => new { code, isGranted = false }).ToArray() }, Ct)).EnsureSuccessStatusCode();
    }

    public static async Task<JsonElement> SetFeatureAsync(PostgresApi api, Guid tenantId, string feature, bool enable, bool cascade = false) =>
        await ReadAsync(await api.ClientWith(api.SuperAdminToken).PutAsJsonAsync(U($"/api/v1/platform/tenants/{tenantId}/features/{feature}"),
            new { enable, autoEnableDependencies = cascade, cascadeDisable = cascade, remarks = "test" }, Ct));

    public static IEnumerable<JsonElement> Items(this JsonElement page) => page.GetProperty("items").EnumerateArray();
}
