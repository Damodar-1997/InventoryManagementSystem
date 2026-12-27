using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Inventory.IntegrationTests.Support;
using static Inventory.IntegrationTests.Support.Api;

namespace Inventory.IntegrationTests;

/// <summary>Backup codes for a lost phone, and moving two-factor to a new phone (ADR 0017).</summary>
public class BackupCodeTests(PostgresApi api)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Backup_codes_need_the_password_are_shown_once_and_each_works_one_time()
    {
        api.RequireDatabase();
        var (tenant, key, token) = await OwnerWithTwoFactorAsync();
        using var client = api.ClientWith(token);

        (await ReadAsync(await client.GetAsync(U("/api/v1/auth/two-factor"), Ct))).GetProperty("backupCodesLeft").GetInt32().ShouldBe(0);
        await client.PostAsJsonAsync(U("/api/v1/auth/two-factor/backup-codes"), new { password = "wrong-password-1" }, Ct)
            .ShouldFailAsync(HttpStatusCode.BadRequest, "wrong_password");

        var codes = await CreateCodesAsync(client);
        codes.Count.ShouldBe(10);
        codes.Distinct().Count().ShouldBe(10);
        codes.ShouldAllBe(c => c.Length == 11 && c[5] == '-');
        var me = await ReadAsync(await client.GetAsync(U("/api/v1/me/context"), Ct));
        me.GetProperty("user").GetProperty("backupCodesLeft").GetInt32().ShouldBe(10);

        // Signs in without the phone; lower case and no dash are fine. The same code never works twice.
        using var anonymous = api.CreateClient();
        var typed = codes[0].Replace("-", string.Empty, StringComparison.Ordinal).ToLowerInvariant();
        (await BackupLoginAsync(anonymous, tenant.AdminUserName, typed)).StatusCode.ShouldBe(HttpStatusCode.OK);
        await BackupLoginAsync(anonymous, tenant.AdminUserName, codes[0]).ShouldFailAsync(HttpStatusCode.Unauthorized, "invalid_backup_code");
        await BackupLoginAsync(anonymous, tenant.AdminUserName, "AAAAA-AAAAA").ShouldFailAsync(HttpStatusCode.Unauthorized, "invalid_backup_code");
        (await ReadAsync(await client.GetAsync(U("/api/v1/auth/two-factor"), Ct))).GetProperty("backupCodesLeft").GetInt32().ShouldBe(9);

        // A backup code does not get past a wrong password.
        (await anonymous.PostAsJsonAsync(U("/api/v1/auth/login"),
            new { userName = tenant.AdminUserName, password = "wrong-password-1", backupCode = codes[1], clientType = "web" }, Ct))
            .StatusCode.ShouldBe(HttpStatusCode.Unauthorized);

        // New codes replace the old ones.
        var fresh = await CreateCodesAsync(client);
        await BackupLoginAsync(anonymous, tenant.AdminUserName, codes[1]).ShouldFailAsync(HttpStatusCode.Unauthorized, "invalid_backup_code");
        (await BackupLoginAsync(anonymous, tenant.AdminUserName, fresh[0])).StatusCode.ShouldBe(HttpStatusCode.OK);
        _ = key;
    }

    [Fact]
    public async Task Backup_codes_and_moving_need_two_factor_on_and_the_key_is_never_shown_again()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        using var plain = api.ClientWith(tenant.AdminToken);
        await plain.PostAsJsonAsync(U("/api/v1/auth/two-factor/backup-codes"), new { password = UserPassword }, Ct)
            .ShouldFailAsync(HttpStatusCode.UnprocessableEntity, "validation_failed");
        await plain.PostAsJsonAsync(U("/api/v1/auth/two-factor/move"), new { password = UserPassword }, Ct)
            .ShouldFailAsync(HttpStatusCode.UnprocessableEntity, "validation_failed");

        var (_, _, token) = await OwnerWithTwoFactorAsync();
        using var client = api.ClientWith(token);
        await client.PostAsync(U("/api/v1/auth/two-factor/setup"), null, Ct).ShouldFailAsync(HttpStatusCode.Conflict, "conflict");
    }

    [Fact]
    public async Task Moving_to_a_new_phone_keeps_the_old_one_until_a_new_code_is_confirmed_then_ends_other_sessions()
    {
        api.RequireDatabase();
        var (tenant, oldKey, token) = await OwnerWithTwoFactorAsync();
        using var client = api.ClientWith(token);
        using var anonymous = api.CreateClient();

        await client.PostAsJsonAsync(U("/api/v1/auth/two-factor/move"), new { password = "wrong-password-1" }, Ct)
            .ShouldFailAsync(HttpStatusCode.BadRequest, "wrong_password");
        await client.PostAsJsonAsync(U("/api/v1/auth/two-factor/move/finish"), new { code = "123456", clientType = "web" }, Ct)
            .ShouldFailAsync(HttpStatusCode.UnprocessableEntity, "validation_failed");

        var move = await ReadAsync(await client.PostAsJsonAsync(U("/api/v1/auth/two-factor/move"), new { password = UserPassword }, Ct));
        var newKey = move.GetProperty("sharedKey").GetString()!;
        newKey.ShouldNotBe(oldKey);
        move.GetProperty("authenticatorUri").GetString()!.ShouldStartWith("otpauth://totp/");

        // Not finished yet: the old phone still signs in, the new one does not.
        (await LoginAsync(anonymous, tenant.AdminUserName, UserPassword, Totp.Code(oldKey, DateTimeOffset.UtcNow))).GetProperty("accessToken").GetString().ShouldNotBeNull();
        await anonymous.PostAsJsonAsync(U("/api/v1/auth/login"),
                new { userName = tenant.AdminUserName, password = UserPassword, twoFactorCode = Totp.Code(newKey, DateTimeOffset.UtcNow), clientType = "web" }, Ct)
            .ShouldFailAsync(HttpStatusCode.Unauthorized, "invalid_two_factor_code");

        // A code from the old phone does not finish the move.
        await client.PostAsJsonAsync(U("/api/v1/auth/two-factor/move/finish"), new { code = Totp.Code(oldKey, DateTimeOffset.UtcNow), clientType = "web" }, Ct)
            .ShouldFailAsync(HttpStatusCode.BadRequest, "invalid_two_factor_code");

        var finished = await ReadAsync(await client.PostAsJsonAsync(U("/api/v1/auth/two-factor/move/finish"),
            new { code = Totp.Code(newKey, DateTimeOffset.UtcNow), clientType = "mobile" }, Ct));
        var fresh = finished.GetProperty("accessToken").GetString()!;

        // Every earlier session ends; the session the move gave keeps working.
        (await client.GetAsync(U("/api/v1/me/context"), Ct)).StatusCode.ShouldBe(HttpStatusCode.Unauthorized);
        using var after = api.ClientWith(fresh);
        (await after.GetAsync(U("/api/v1/me/context"), Ct)).StatusCode.ShouldBe(HttpStatusCode.OK);

        // Now only the new phone works.
        await anonymous.PostAsJsonAsync(U("/api/v1/auth/login"),
                new { userName = tenant.AdminUserName, password = UserPassword, twoFactorCode = Totp.Code(oldKey, DateTimeOffset.UtcNow), clientType = "web" }, Ct)
            .ShouldFailAsync(HttpStatusCode.Unauthorized, "invalid_two_factor_code");
        (await LoginAsync(anonymous, tenant.AdminUserName, UserPassword, Totp.Code(newKey, DateTimeOffset.UtcNow))).GetProperty("accessToken").GetString().ShouldNotBeNull();

        // The move cannot be finished twice.
        await after.PostAsJsonAsync(U("/api/v1/auth/two-factor/move/finish"), new { code = Totp.Code(newKey, DateTimeOffset.UtcNow), clientType = "web" }, Ct)
            .ShouldFailAsync(HttpStatusCode.UnprocessableEntity, "validation_failed");
    }

    [Fact]
    public async Task It_can_be_turned_off_with_the_password_and_a_code()
    {
        api.RequireDatabase();
        var (tenant, key, token) = await OwnerWithTwoFactorAsync();
        using var client = api.ClientWith(token);
        await CreateCodesAsync(client);

        await client.PostAsJsonAsync(U("/api/v1/auth/two-factor/disable"), new { password = "wrong-password-1", code = Totp.Code(key, DateTimeOffset.UtcNow) }, Ct)
            .ShouldFailAsync(HttpStatusCode.BadRequest, "wrong_password");
        await client.PostAsJsonAsync(U("/api/v1/auth/two-factor/disable"), new { password = UserPassword, code = "000000" }, Ct)
            .ShouldFailAsync(HttpStatusCode.BadRequest, "invalid_two_factor_code");

        (await client.PostAsJsonAsync(U("/api/v1/auth/two-factor/disable"), new { password = UserPassword, code = Totp.Code(key, DateTimeOffset.UtcNow) }, Ct))
            .IsSuccessStatusCode.ShouldBeTrue();
        var status = await ReadAsync(await client.GetAsync(U("/api/v1/auth/two-factor"), Ct));
        status.GetProperty("enabled").GetBoolean().ShouldBeFalse();
        status.GetProperty("backupCodesLeft").GetInt32().ShouldBe(0);

        // Signs in without a code now, and can set it up again with a new key.
        using var anonymous = api.CreateClient();
        (await LoginAsync(anonymous, tenant.AdminUserName, UserPassword)).GetProperty("accessToken").GetString().ShouldNotBeNull();
        var again = await ReadAsync(await client.PostAsync(U("/api/v1/auth/two-factor/setup"), null, Ct));
        again.GetProperty("sharedKey").GetString().ShouldNotBe(key);
    }

    /// <summary>A business whose Owner has set up two-factor: (tenant, authenticator key, a full-session token).</summary>
    private async Task<(TestTenant Tenant, string Key, string Token)> OwnerWithTwoFactorAsync()
    {
        var tenant = await CreateTenantAsync(api);
        await SetFeatureAsync(api, tenant.Id, "TWO_FACTOR", enable: true);
        using var client = api.ClientWith(tenant.AdminToken);
        var setup = await ReadAsync(await client.PostAsync(U("/api/v1/auth/two-factor/setup"), null, Ct));
        var key = setup.GetProperty("sharedKey").GetString()!;
        var enabled = await ReadAsync(await client.PostAsJsonAsync(U("/api/v1/auth/two-factor/enable"),
            new { code = Totp.Code(key, DateTimeOffset.UtcNow), clientType = "mobile" }, Ct));
        return (tenant, key, enabled.GetProperty("accessToken").GetString()!);
    }

    private static async Task<List<string>> CreateCodesAsync(HttpClient client)
    {
        var body = await ReadAsync(await client.PostAsJsonAsync(U("/api/v1/auth/two-factor/backup-codes"), new { password = UserPassword }, Ct));
        return body.GetProperty("codes").EnumerateArray().Select(c => c.GetString()!).ToList();
    }

    private static Task<HttpResponseMessage> BackupLoginAsync(HttpClient client, string userName, string code) =>
        client.PostAsJsonAsync(U("/api/v1/auth/login"), new { userName, password = UserPassword, backupCode = code, clientType = "web" }, Ct);
}
