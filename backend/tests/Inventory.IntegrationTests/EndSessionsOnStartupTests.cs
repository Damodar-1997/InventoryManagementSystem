using System.Net;
using System.Net.Http.Json;
using Inventory.Application.Abstractions;
using Inventory.Infrastructure.Identity;
using Inventory.Infrastructure.Persistence;
using Inventory.IntegrationTests.Support;
using Inventory.Shared;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using static Inventory.IntegrationTests.Support.Api;

namespace Inventory.IntegrationTests;

/// <summary>Signs out every session in the shared database, so it never runs alongside other tests.</summary>
[CollectionDefinition(DisableParallelization = true)]
public sealed class SignsEveryoneOut;

/// <summary>Auth:Sessions:EndAllOnStartup (development only): an API start signs everyone out.</summary>
[Collection(typeof(SignsEveryoneOut))]
public class EndSessionsOnStartupTests(PostgresApi api)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Startup_ends_open_sessions_only_when_the_setting_is_on()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        using var client = api.CreateClient();
        var token = (await MobileLoginAsync(client, tenant.AdminUserName, UserPassword)).GetProperty("refreshToken").GetString()!;

        await RunAsync(endAllOnStartup: false);
        var rotated = await ReadAsync(await client.PostAsJsonAsync(U("/api/v1/auth/refresh"), new { refreshToken = token, clientType = "mobile" }, Ct));
        token = rotated.GetProperty("refreshToken").GetString()!;

        await RunAsync(endAllOnStartup: true);
        await api.RenewSuperAdminTokenAsync(); // the shared Super Admin session was ended too
        await client.PostAsJsonAsync(U("/api/v1/auth/refresh"), new { refreshToken = token, clientType = "mobile" }, Ct)
            .ShouldFailAsync(HttpStatusCode.Unauthorized, "invalid_refresh_token");

        // Signing in again works as usual.
        (await LoginAsync(client, tenant.AdminUserName, UserPassword)).GetProperty("accessToken").GetString().ShouldNotBeNullOrEmpty();
    }

    private async Task RunAsync(bool endAllOnStartup)
    {
        var scope = api.Services.CreateAsyncScope();
        await using (scope)
        {
            scope.ServiceProvider.GetRequiredService<TenantContext>().EnterSystemScope();
            var seeder = new EndSessionsOnStartup(
                scope.ServiceProvider.GetRequiredService<InventoryDbContext>(),
                new SessionOptions { EndAllOnStartup = endAllOnStartup },
                scope.ServiceProvider.GetRequiredService<IClock>(),
                NullLogger<EndSessionsOnStartup>.Instance);
            await seeder.SeedAsync(Ct);
        }
    }
}
