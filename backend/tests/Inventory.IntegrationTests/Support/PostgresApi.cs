using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Npgsql;
using Testcontainers.PostgreSql;

[assembly: AssemblyFixture(typeof(Inventory.IntegrationTests.Support.PostgresApi))]

namespace Inventory.IntegrationTests.Support;

/// <summary>
/// The real API on a throwaway PostgreSQL 17 (Testcontainers), with the production role split: migrations as the
/// owner, tenant requests as ims_app (RLS), platform work as ims_platform (BYPASSRLS). One container per test run.
/// Without Docker the database tests are skipped locally; on CI (CI=true) a missing Docker fails the run instead.
/// All passwords here are throwaway test values for this container only.
/// </summary>
public sealed class PostgresApi : WebApplicationFactory<Program>, IAsyncLifetime
{
    internal const string SuperAdminUserName = "superadmin";
    internal const string BootstrapPassword = "bootstrap-pass-123";
    internal const string SuperAdminPassword = "superadmin-pass-456";
    private const string AppPassword = "app_test_pw";
    private const string PlatformPassword = "platform_test_pw";

    private PostgreSqlContainer? _container;
    private string? _superAdminKey;

    public bool Available { get; private set; }

    public string? UnavailableReason { get; private set; }

    internal string OwnerConnectionString => _container!.GetConnectionString();

    internal string AppConnectionString => new NpgsqlConnectionStringBuilder(OwnerConnectionString) { Username = "ims_app", Password = AppPassword }.ConnectionString;

    /// <summary>An access token of the fully enrolled Super Admin.</summary>
    internal string SuperAdminToken { get; private set; } = string.Empty;

    public async ValueTask InitializeAsync()
    {
        try
        {
            _container = new PostgreSqlBuilder("postgres:17-alpine")
                .WithDatabase("inventory")
                .WithUsername("ims_owner")
                .WithPassword("owner_test_pw")
                .Build();
            await _container.StartAsync();
        }
        catch (Exception ex) when (Environment.GetEnvironmentVariable("CI") is null)
        {
            UnavailableReason = $"Docker is not available ({ex.GetType().Name}); install Docker Desktop to run the database tests.";
            return;
        }

        // What deploy/postgres/init does: the runtime roles get logins; the migration only creates them NOLOGIN if absent.
        await using (var connection = new NpgsqlConnection(OwnerConnectionString))
        {
            await connection.OpenAsync();
            await using var command = connection.CreateCommand();
            command.CommandText = $"""
                CREATE ROLE ims_app LOGIN PASSWORD '{AppPassword}';
                CREATE ROLE ims_platform LOGIN BYPASSRLS PASSWORD '{PlatformPassword}';
                """;
            await command.ExecuteNonQueryAsync();
        }

        _ = Server; // builds the host: migrations, catalogue sync and the bootstrap Super Admin run here
        Available = true;
        SuperAdminToken = await EnrolSuperAdminAsync();
    }

    public override async ValueTask DisposeAsync()
    {
        await base.DisposeAsync();
        if (_container is not null)
        {
            await _container.DisposeAsync();
        }
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Testing");
        builder.UseSetting("ConnectionStrings:InventoryOwner", OwnerConnectionString);
        builder.UseSetting("ConnectionStrings:Inventory", AppConnectionString);
        builder.UseSetting("ConnectionStrings:InventoryPlatform",
            new NpgsqlConnectionStringBuilder(OwnerConnectionString) { Username = "ims_platform", Password = PlatformPassword }.ConnectionString);
        builder.UseSetting("Database:ApplyMigrationsOnStartup", "true");
        builder.UseSetting("Bootstrap:SuperAdmin:UserName", SuperAdminUserName);
        builder.UseSetting("Bootstrap:SuperAdmin:Password", BootstrapPassword);
        builder.UseSetting("Auth:RateLimit:PermitPerMinute", "100000");
        builder.UseSetting("Inventory:Reconciliation:Enabled", "false");
        builder.UseSetting("Email:OutboxEnabled", "false");
        builder.UseSetting("Email:DailySummaryEnabled", "false");
        builder.UseSetting("Email:PickupDirectory", MailPickupDirectory);
        builder.UseSetting("WhatsApp:OutboxEnabled", "false");
        builder.UseSetting("WhatsApp:PickupDirectory", WhatsAppPickupDirectory);
        builder.UseSetting("Storage:Root", Path.Combine(Path.GetTempPath(), "ims-tests", Guid.NewGuid().ToString("N")));
    }

    /// <summary>Where the e-mail outbox writes messages in tests (.eml files) instead of sending them.</summary>
    internal string MailPickupDirectory { get; } = Path.Combine(Path.GetTempPath(), "ims-tests-mail", Guid.NewGuid().ToString("N"));

    /// <summary>Where the WhatsApp outbox writes the Meta request bodies in tests (.json files) instead of calling Meta.</summary>
    internal string WhatsAppPickupDirectory { get; } = Path.Combine(Path.GetTempPath(), "ims-tests-whatsapp", Guid.NewGuid().ToString("N"));

    /// <summary>Skips the calling test when Docker is not available locally.</summary>
    internal void RequireDatabase() => Assert.SkipUnless(Available, UnavailableReason ?? "Database not available.");

    internal HttpClient ClientWith(string? token)
    {
        var client = CreateClient();
        if (token is not null)
        {
            client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        }

        return client;
    }

    /// <summary>A fresh Super Admin session (new access token).</summary>
    /// <summary>Signs the shared Super Admin in again, for tests that end every session.</summary>
    internal async Task RenewSuperAdminTokenAsync() => SuperAdminToken = await SuperAdminSignInAsync();

    /// <summary>The Super Admin's current authenticator code.</summary>
    internal string SuperAdminCode() => Totp.Code(_superAdminKey!, DateTimeOffset.UtcNow);

    internal async Task<string> SuperAdminSignInAsync()
    {
        using var client = CreateClient();
        var body = await Api.LoginAsync(client, SuperAdminUserName, SuperAdminPassword, Totp.Code(_superAdminKey!, DateTimeOffset.UtcNow));
        return body.GetProperty("accessToken").GetString()!;
    }

    /// <summary>
    /// First sign-in of the bootstrap account: only the bootstrap password must be replaced (two-factor is optional,
    /// ADR 0017). The tests then turn two-factor on, so the shared Super Admin signs in with a code like a careful owner.
    /// </summary>
    private async Task<string> EnrolSuperAdminAsync()
    {
        using var client = CreateClient();
        var first = await Api.LoginAsync(client, SuperAdminUserName, BootstrapPassword);
        first.GetProperty("requires").GetString().ShouldBe("password_change");

        using var changing = ClientWith(first.GetProperty("accessToken").GetString());
        var changed = await Api.ReadAsync(await changing.PostAsJsonAsync(new Uri("/api/v1/auth/change-password", UriKind.Relative),
            new { currentPassword = BootstrapPassword, newPassword = SuperAdminPassword, clientType = "web" }));
        changed.GetProperty("requires").ValueKind.ShouldBe(JsonValueKind.Null);

        using var full = ClientWith(changed.GetProperty("accessToken").GetString());
        var setup = await Api.ReadAsync(await full.PostAsync(new Uri("/api/v1/auth/two-factor/setup", UriKind.Relative), null));
        _superAdminKey = setup.GetProperty("sharedKey").GetString()!;
        var enabled = await Api.ReadAsync(await full.PostAsJsonAsync(new Uri("/api/v1/auth/two-factor/enable", UriKind.Relative),
            new { code = Totp.Code(_superAdminKey, DateTimeOffset.UtcNow), clientType = "web" }));
        enabled.GetProperty("requires").ValueKind.ShouldBe(JsonValueKind.Null);
        return enabled.GetProperty("accessToken").GetString()!;
    }
}
