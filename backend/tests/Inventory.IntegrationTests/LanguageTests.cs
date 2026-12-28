using System.Net;
using System.Net.Http.Json;
using Inventory.IntegrationTests.Support;
using static Inventory.IntegrationTests.Support.Api;

namespace Inventory.IntegrationTests;

/// <summary>Each user chooses the language of the screens; the website and the phone read it from /me/context.</summary>
public class LanguageTests(PostgresApi api)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_user_chooses_their_own_language_and_others_keep_theirs()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        var (_, staffToken) = await CreateUserAsync(api, tenant, "STAFF");
        using var staff = api.ClientWith(staffToken);
        using var owner = api.ClientWith(tenant.AdminToken);

        (await LanguageAsync(staff)).ShouldBe("en");
        (await staff.PutAsJsonAsync(U("/api/v1/me/language"), new { language = "te" }, Ct)).StatusCode.ShouldBe(HttpStatusCode.NoContent);
        (await LanguageAsync(staff)).ShouldBe("te");
        (await LanguageAsync(owner)).ShouldBe("en");

        (await owner.PutAsJsonAsync(U("/api/v1/me/language"), new { language = "HI" }, Ct)).StatusCode.ShouldBe(HttpStatusCode.NoContent);
        (await LanguageAsync(owner)).ShouldBe("hi");
        (await LanguageAsync(staff)).ShouldBe("te");

        await staff.PutAsJsonAsync(U("/api/v1/me/language"), new { language = "fr" }, Ct).ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");
        (await staff.PutAsJsonAsync(U("/api/v1/me/language"), new { language = "en" }, Ct)).StatusCode.ShouldBe(HttpStatusCode.NoContent);
        (await LanguageAsync(staff)).ShouldBe("en");

        // The Super Admin chooses too.
        using var platform = api.ClientWith(api.SuperAdminToken);
        (await platform.PutAsJsonAsync(U("/api/v1/me/language"), new { language = "hi" }, Ct)).StatusCode.ShouldBe(HttpStatusCode.NoContent);
        (await LanguageAsync(platform)).ShouldBe("hi");
        (await platform.PutAsJsonAsync(U("/api/v1/me/language"), new { language = "en" }, Ct)).EnsureSuccessStatusCode();
    }

    private static async Task<string> LanguageAsync(HttpClient client) =>
        (await ReadAsync(await client.GetAsync(U("/api/v1/me/context"), Ct))).GetProperty("user").GetProperty("language").GetString()!;
}
