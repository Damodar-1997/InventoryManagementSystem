using System.Net;
using Inventory.API.Security;
using Inventory.Domain.Authorization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;

namespace Inventory.IntegrationTests;

/// <summary>
/// docs/design/03 §3.1: every /api/v1 endpoint (other than sign-in, registration and system info) declares a feature
/// (or AlwaysOn) and a permission (or "any signed-in user"). A new endpoint without them fails the build here.
/// </summary>
public class EndpointDeclarationTests(ApiSmokeTests.NoDatabaseApi factory) : IClassFixture<ApiSmokeTests.NoDatabaseApi>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private List<RouteEndpoint> ApiEndpoints() =>
        factory.Services.GetRequiredService<EndpointDataSource>().Endpoints
            .OfType<RouteEndpoint>()
            .Where(e => e.RoutePattern.RawText?.StartsWith("/api/v1", StringComparison.Ordinal) == true)
            .ToList();

    private static string Describe(RouteEndpoint e) => $"{e.DisplayName} ({e.RoutePattern.RawText})";

    private static bool IsAnonymous(RouteEndpoint e) => e.Metadata.GetMetadata<IAllowAnonymous>() is not null;

    private static bool IsAuthEndpoint(RouteEndpoint e) => e.RoutePattern.RawText!.StartsWith("/api/v1/auth", StringComparison.Ordinal);

    [Fact]
    public void Api_has_endpoints_to_check() => ApiEndpoints().Count.ShouldBeGreaterThan(30);

    [Fact]
    public void Every_protected_endpoint_declares_a_feature_and_a_permission()
    {
        var missing = ApiEndpoints()
            .Where(e => !IsAnonymous(e) && !IsAuthEndpoint(e))
            .Where(e =>
                (e.Metadata.GetMetadata<FeatureRequirement>() is null && e.Metadata.GetMetadata<AlwaysOnFeature>() is null)
                || (e.Metadata.GetMetadata<PermissionRequirement>() is null && e.Metadata.GetMetadata<AnyAuthenticatedUser>() is null))
            .Select(Describe)
            .ToList();

        missing.ShouldBeEmpty();
    }

    [Fact]
    public void Every_report_endpoint_declares_the_features_and_permissions_of_its_report()
    {
        foreach (var report in Inventory.Application.Reports.ReportCatalog.All)
        {
            var endpoint = ApiEndpoints().Single(e => e.RoutePattern.RawText == $"/api/v1/reports/{report.Code}");
            endpoint.Metadata.GetOrderedMetadata<FeatureRequirement>().Select(f => f.FeatureCode).ShouldBe(report.Features, ignoreOrder: true, report.Code);
            endpoint.Metadata.GetOrderedMetadata<PermissionRequirement>().Select(p => p.PermissionCode).ShouldBe(report.Permissions, ignoreOrder: true, report.Code);
        }
    }

    [Fact]
    public void Anonymous_endpoints_are_only_the_known_ones()
    {
        var anonymous = ApiEndpoints().Where(IsAnonymous).Select(e => e.RoutePattern.RawText!).Order(StringComparer.Ordinal).ToList();

        anonymous.ShouldBe(
            ["/api/v1/auth/forgot-password", "/api/v1/auth/login", "/api/v1/auth/refresh", "/api/v1/auth/reset-password", "/api/v1/registration", "/api/v1/system/info"],
            ignoreOrder: true);
    }

    [Fact]
    public void Platform_endpoints_are_platform_only_and_use_platform_permissions()
    {
        var platform = ApiEndpoints().Where(e => e.RoutePattern.RawText!.StartsWith("/api/v1/platform", StringComparison.Ordinal)).ToList();

        platform.ShouldNotBeEmpty();
        platform.Where(e => e.Metadata.GetMetadata<PlatformOnly>() is null).Select(Describe).ShouldBeEmpty();
        platform.SelectMany(e => e.Metadata.GetOrderedMetadata<PermissionRequirement>())
            .Where(p => !PermissionCatalog.Get(p.PermissionCode).IsPlatform)
            .ShouldBeEmpty();
    }

    [Fact]
    public void Tenant_endpoints_never_require_platform_permissions()
    {
        var tenantEndpoints = ApiEndpoints().Where(e => !e.RoutePattern.RawText!.StartsWith("/api/v1/platform", StringComparison.Ordinal));

        tenantEndpoints.SelectMany(e => e.Metadata.GetOrderedMetadata<PermissionRequirement>())
            .Where(p => !PermissionCatalog.Contains(p.PermissionCode) || PermissionCatalog.Get(p.PermissionCode).IsPlatform)
            .Select(p => p.PermissionCode)
            .ShouldBeEmpty();
    }

    [Theory]
    [InlineData("/api/v1/me/context")]
    [InlineData("/api/v1/users")]
    [InlineData("/api/v1/platform/tenants")]
    [InlineData("/api/v1/audit-logs")]
    public async Task Protected_endpoints_return_401_without_a_token(string path)
    {
        using var client = factory.CreateClient();

        var response = await client.GetAsync(new Uri(path, UriKind.Relative), Ct);

        response.StatusCode.ShouldBe(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task A_forged_token_is_rejected()
    {
        using var client = factory.CreateClient();
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/me/context");
        request.Headers.Authorization = new("Bearer",
            "eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJzdWIiOiIwMDAwMDAwMC0wMDAwLTAwMDAtMDAwMC0wMDAwMDAwMDAwMDEiLCJwYSI6IjEifQ.");

        var response = await client.SendAsync(request, Ct);

        response.StatusCode.ShouldBe(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task OpenApi_document_lists_the_phase_1_endpoints()
    {
        using var client = factory.CreateClient();

        var json = await client.GetStringAsync(new Uri("/openapi/v1.json", UriKind.Relative), Ct);

        foreach (var path in new[] { "/api/v1/auth/login", "/api/v1/me/context", "/api/v1/users", "/api/v1/platform/tenants/{tenantId}/features/{featureCode}", "/api/v1/audit-logs" })
        {
            json.ShouldContain($"\"{path}\"");
        }
    }
}
