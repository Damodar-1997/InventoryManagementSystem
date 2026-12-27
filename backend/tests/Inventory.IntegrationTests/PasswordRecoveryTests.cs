using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;
using Inventory.IntegrationTests.Support;
using MimeKit;
using static Inventory.IntegrationTests.Support.Api;

namespace Inventory.IntegrationTests;

/// <summary>Forgot password: a 6-digit code by e-mail, or a request to the people who manage users.</summary>
public partial class PasswordRecoveryTests(PostgresApi api)
{
    private const string NewPassword = "brand-new-pass-7";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_code_from_the_business_mailbox_sets_a_new_password_and_ends_every_session()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        using var owner = api.ClientWith(tenant.AdminToken);
        await ReadAsync(await owner.PutAsJsonAsync(U("/api/v1/settings/email"), new
        {
            host = "smtp.example.com", port = 587, security = "starttls", userName = "shop@example.com", password = "app-password-1",
            fromAddress = "shop@example.com", fromName = "Test Shop",
        }, Ct));
        var (userName, email, token) = await StaffWithEmailAsync(owner);
        using var anonymous = api.CreateClient();

        (await anonymous.PostAsJsonAsync(U("/api/v1/auth/forgot-password"), new { login = email }, Ct)).StatusCode.ShouldBe(HttpStatusCode.NoContent);
        var code = await CodeSentToAsync(email);

        var wrong = code == "000000" ? "111111" : "000000";
        await anonymous.PostAsJsonAsync(U("/api/v1/auth/reset-password"), new { login = userName, code = wrong, newPassword = NewPassword }, Ct)
            .ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");
        // The right code with a weak password: refused, and the code still works.
        await anonymous.PostAsJsonAsync(U("/api/v1/auth/reset-password"), new { login = userName, code, newPassword = "short" }, Ct)
            .ShouldFailAsync(HttpStatusCode.BadRequest, "password_rejected");
        (await anonymous.PostAsJsonAsync(U("/api/v1/auth/reset-password"), new { login = userName, code, newPassword = NewPassword }, Ct))
            .StatusCode.ShouldBe(HttpStatusCode.NoContent);

        using var old = api.ClientWith(token);
        (await old.GetAsync(U("/api/v1/me/context"), Ct)).StatusCode.ShouldBe(HttpStatusCode.Unauthorized);
        await LoginAsync(anonymous, userName, NewPassword);
        await anonymous.PostAsJsonAsync(U("/api/v1/auth/reset-password"), new { login = userName, code, newPassword = "another-pass-8" }, Ct)
            .ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");
    }

    [Fact]
    public async Task Without_a_mailbox_the_owner_is_asked_to_help_and_unknown_names_get_the_same_answer()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        using var owner = api.ClientWith(tenant.AdminToken);
        var (userName, _, _) = await StaffWithEmailAsync(owner);
        using var anonymous = api.CreateClient();

        (await anonymous.PostAsJsonAsync(U("/api/v1/auth/forgot-password"), new { login = userName }, Ct)).StatusCode.ShouldBe(HttpStatusCode.NoContent);
        (await anonymous.PostAsJsonAsync(U("/api/v1/auth/forgot-password"), new { login = "nobody-" + Guid.NewGuid().ToString("N")[..8] }, Ct))
            .StatusCode.ShouldBe(HttpStatusCode.NoContent);
        await anonymous.PostAsJsonAsync(U("/api/v1/auth/forgot-password"), new { login = " " }, Ct).ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");

        var help = await WaitForAsync(async () =>
        {
            var page = await ReadAsync(await owner.GetAsync(U("/api/v1/notifications"), Ct));
            return page.Items().FirstOrDefault(n => n.GetProperty("type").GetString() == "password_help") is { ValueKind: JsonValueKind.Object } found ? found : (JsonElement?)null;
        });
        help.GetProperty("title").GetString()!.ShouldContain("forgot their password");
        help.GetProperty("entityType").GetString().ShouldBe("user");

        // No code was made, so nothing can be guessed.
        await anonymous.PostAsJsonAsync(U("/api/v1/auth/reset-password"), new { login = userName, code = "123456", newPassword = NewPassword }, Ct)
            .ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");
    }

    [Fact]
    public async Task Five_wrong_codes_end_the_code()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        using var owner = api.ClientWith(tenant.AdminToken);
        await ReadAsync(await owner.PutAsJsonAsync(U("/api/v1/settings/email"), new
        {
            host = "smtp.example.com", port = 587, security = "starttls", userName = "shop@example.com", password = "app-password-1",
            fromAddress = "shop@example.com", fromName = "Test Shop",
        }, Ct));
        var (userName, email, _) = await StaffWithEmailAsync(owner);
        using var anonymous = api.CreateClient();
        await anonymous.PostAsJsonAsync(U("/api/v1/auth/forgot-password"), new { login = userName }, Ct);
        var code = await CodeSentToAsync(email);
        var wrong = code == "000000" ? "111111" : "000000";

        for (var i = 0; i < 5; i++)
        {
            await anonymous.PostAsJsonAsync(U("/api/v1/auth/reset-password"), new { login = userName, code = wrong, newPassword = NewPassword }, Ct)
                .ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");
        }

        await anonymous.PostAsJsonAsync(U("/api/v1/auth/reset-password"), new { login = userName, code, newPassword = NewPassword }, Ct)
            .ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");
    }

    private async Task<(string UserName, string Email, string Token)> StaffWithEmailAsync(HttpClient owner)
    {
        var userName = $"user{Guid.NewGuid():N}"[..20];
        var email = $"{userName}@example.com";
        await ReadAsync(await owner.PostAsJsonAsync(U("/api/v1/users"), new
        {
            fullName = "Staff " + userName, userName, email, phone = (string?)null, temporaryPassword = TemporaryPassword, roles = new[] { "BILLING_OPERATOR" }, branchIds = Array.Empty<Guid>(),
        }, Ct), HttpStatusCode.Created);
        return (userName, email, await FirstSignInAsync(api, userName, TemporaryPassword));
    }

    /// <summary>The code in the e-mail written to the pickup folder for <paramref name="email"/> (the worker runs in the background).</summary>
    private async Task<string> CodeSentToAsync(string email) => await WaitForAsync(async () =>
    {
        foreach (var file in Directory.Exists(api.MailPickupDirectory) ? Directory.GetFiles(api.MailPickupDirectory, "*.eml") : [])
        {
            using var message = await MimeMessage.LoadAsync(file, Ct);
            if (message.To.Mailboxes.Any(m => m.Address == email) && CodePattern().Match(message.TextBody ?? string.Empty) is { Success: true } match)
            {
                return match.Groups[1].Value;
            }
        }

        return null;
    });

    private static async Task<T> WaitForAsync<T>(Func<Task<T?>> probe) where T : class => (await WaitForStructAsync(async () => await probe() is { } value ? new Box<T>(value) : null)).Value;

    private static async Task<JsonElement> WaitForAsync(Func<Task<JsonElement?>> probe) => (await WaitForStructAsync(async () => await probe() is { } value ? new Box<JsonElement>(value) : null)).Value;

    private static async Task<Box<T>> WaitForStructAsync<T>(Func<Task<Box<T>?>> probe)
    {
        for (var i = 0; i < 100; i++)
        {
            if (await probe() is { } found)
            {
                return found;
            }

            await Task.Delay(100, Ct);
        }

        throw new TimeoutException("The forgot-password request was not handled in 10 seconds.");
    }

    private sealed record Box<T>(T Value);

    [GeneratedRegex(@"new password is: (\d{6})")]
    private static partial Regex CodePattern();
}
