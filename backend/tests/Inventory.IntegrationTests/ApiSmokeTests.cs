using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Inventory.IntegrationTests;

/// <summary>
/// Hosts the real API in memory. No database is configured here, so readiness must report 503.
/// Database-backed integration tests (Testcontainers + PostgreSQL) arrive in Phase 1.
/// </summary>
public class ApiSmokeTests(ApiSmokeTests.NoDatabaseApi factory) : IClassFixture<ApiSmokeTests.NoDatabaseApi>
{
    public sealed class NoDatabaseApi : WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.UseEnvironment("Testing");
            builder.UseSetting("ConnectionStrings:Inventory", "");
        }
    }

    private readonly HttpClient _client = factory.CreateClient();
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Liveness_is_healthy_without_dependencies()
    {
        var response = await _client.GetAsync(new Uri("/health/live", UriKind.Relative), Ct);

        response.StatusCode.ShouldBe(HttpStatusCode.OK);
        (await response.Content.ReadAsStringAsync(Ct)).ShouldBe("Healthy");
    }

    [Fact]
    public async Task Readiness_is_503_when_database_is_not_configured_and_leaks_no_details()
    {
        var response = await _client.GetAsync(new Uri("/health/ready", UriKind.Relative), Ct);

        response.StatusCode.ShouldBe(HttpStatusCode.ServiceUnavailable);
        (await response.Content.ReadAsStringAsync(Ct)).ShouldBe("Unhealthy");
    }

    [Fact]
    public async Task System_info_returns_name_and_version()
    {
        var info = await _client.GetFromJsonAsync<SystemInfoDto>(new Uri("/api/v1/system/info", UriKind.Relative), Ct);

        info.ShouldNotBeNull();
        info.Name.ShouldBe("Smart Inventory Management System API");
        info.Version.ShouldNotBeNullOrWhiteSpace();
    }

    [Fact]
    public async Task OpenApi_document_is_served_and_lists_endpoints()
    {
        var json = await _client.GetStringAsync(new Uri("/openapi/v1.json", UriKind.Relative), Ct);

        json.ShouldContain("\"openapi\"");
        json.ShouldContain("/api/v1/system/info");
        json.ShouldContain("\"title\": \"Smart Inventory Management System API\"");
        json.ShouldContain("\"version\": \"0.1.0\"");
    }

    [Fact]
    public async Task Well_formed_correlation_id_is_echoed()
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, "/health/live");
        request.Headers.Add("X-Correlation-Id", "test-123");

        var response = await _client.SendAsync(request, Ct);

        response.Headers.GetValues("X-Correlation-Id").ShouldHaveSingleItem().ShouldBe("test-123");
    }

    [Fact]
    public async Task Malformed_correlation_id_is_replaced()
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, "/health/live");
        request.Headers.TryAddWithoutValidation("X-Correlation-Id", "bad id\" <script>");

        var response = await _client.SendAsync(request, Ct);

        response.Headers.GetValues("X-Correlation-Id").ShouldHaveSingleItem().ShouldNotContain("<");
    }

    [Fact]
    public async Task Responses_carry_baseline_security_headers()
    {
        var response = await _client.GetAsync(new Uri("/health/live", UriKind.Relative), Ct);

        response.Headers.GetValues("X-Content-Type-Options").ShouldHaveSingleItem().ShouldBe("nosniff");
        response.Headers.GetValues("X-Frame-Options").ShouldHaveSingleItem().ShouldBe("DENY");
    }

    private sealed record SystemInfoDto(string Name, string Version);
}
