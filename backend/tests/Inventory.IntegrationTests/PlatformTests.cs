using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Inventory.IntegrationTests.Support;
using static Inventory.IntegrationTests.Support.Api;

namespace Inventory.IntegrationTests;

/// <summary>
/// The Super Admin's own pages: dashboard, a business's usage, plans and the system page. Counts only, and closed to
/// business users whatever their permissions.
/// </summary>
public class PlatformTests(PostgresApi api)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task The_dashboard_counts_businesses_and_lists_those_waiting_for_approval()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        using var anonymous = api.CreateClient();
        var suffix = Guid.NewGuid().ToString("N")[..8];
        await ReadAsync(await anonymous.PostAsJsonAsync(U("/api/v1/registration"), new
        {
            businessName = "Waiting shop " + suffix,
            legalName = (string?)null,
            tenantCode = "W-" + suffix.ToUpperInvariant(),
            admin = new { fullName = "Waiting owner", userName = "wait" + suffix, email = (string?)null, phone = (string?)null, password = UserPassword },
        }, Ct), HttpStatusCode.Accepted);

        using var platform = api.ClientWith(api.SuperAdminToken);
        var dashboard = await ReadAsync(await platform.GetAsync(U("/api/v1/platform/dashboard"), Ct));
        var businesses = dashboard.GetProperty("businesses");
        businesses.GetProperty("total").GetInt32().ShouldBeGreaterThanOrEqualTo(2);
        businesses.GetProperty("active").GetInt32().ShouldBeGreaterThanOrEqualTo(1);
        businesses.GetProperty("pending").GetInt32().ShouldBeGreaterThanOrEqualTo(1);
        dashboard.GetProperty("users").GetProperty("total").GetInt32().ShouldBeGreaterThanOrEqualTo(1);
        dashboard.GetProperty("waiting").EnumerateArray().ShouldAllBe(t => t.GetProperty("status").GetString() == "pending");
        dashboard.GetProperty("waiting").EnumerateArray().ShouldContain(t => t.GetProperty("code").GetString() == "W-" + suffix.ToUpperInvariant());
        dashboard.GetProperty("plans").EnumerateArray().ShouldContain(p => p.GetProperty("planCode").GetString() == "STANDARD");

        // A business owner has no way in, whatever they hold in their own business.
        using var owner = api.ClientWith(tenant.AdminToken);
        (await owner.GetAsync(U("/api/v1/platform/dashboard"), Ct)).StatusCode.ShouldBe(HttpStatusCode.Forbidden);
        (await owner.GetAsync(U($"/api/v1/platform/tenants/{tenant.Id}/usage"), Ct)).StatusCode.ShouldBe(HttpStatusCode.Forbidden);
        (await owner.GetAsync(U("/api/v1/platform/system"), Ct)).StatusCode.ShouldBe(HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task Usage_shows_counts_of_one_business_only()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        var other = await CreateTenantAsync(api);
        using var owner = api.ClientWith(tenant.AdminToken);
        var units = await CatalogTests.UnitsAsync(owner);
        await ReadAsync(await owner.PostAsJsonAsync(U("/api/v1/products"), CatalogTests.NewProduct(units["PCS"], "Usage pen"), Ct), HttpStatusCode.Created);

        using var platform = api.ClientWith(api.SuperAdminToken);
        var usage = await ReadAsync(await platform.GetAsync(U($"/api/v1/platform/tenants/{tenant.Id}/usage"), Ct));
        usage.GetProperty("tenantId").GetGuid().ShouldBe(tenant.Id);
        usage.GetProperty("users").GetInt32().ShouldBe(1);
        usage.GetProperty("products").GetInt32().ShouldBe(1);
        usage.GetProperty("featuresOn").GetInt32().ShouldBeGreaterThan(0);
        usage.GetProperty("lastSignInAt").ValueKind.ShouldBe(JsonValueKind.String);

        var empty = await ReadAsync(await platform.GetAsync(U($"/api/v1/platform/tenants/{other.Id}/usage"), Ct));
        empty.GetProperty("products").GetInt32().ShouldBe(0);

        (await platform.GetAsync(U($"/api/v1/platform/tenants/{Guid.NewGuid()}/usage"), Ct)).StatusCode.ShouldBe(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task A_plan_is_created_and_edited_and_must_include_what_its_features_need()
    {
        api.RequireDatabase();
        using var platform = api.ClientWith(api.SuperAdminToken);
        var code = "P_" + Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();

        // Expiry needs Batch tracking, which needs Inventory.
        await platform.PostAsJsonAsync(U("/api/v1/platform/plans"),
                new { code, name = "Test plan", description = (string?)null, isDefault = false, features = new[] { "EXPIRY" } }, Ct)
            .ShouldFailAsync(HttpStatusCode.UnprocessableEntity, "missing_dependencies");

        var created = await ReadAsync(await platform.PostAsJsonAsync(U("/api/v1/platform/plans"),
            new { code = code.ToLowerInvariant(), name = "Test plan", description = "For tests", isDefault = false, features = new[] { "INVENTORY", "SALES" } }, Ct),
            HttpStatusCode.Created);
        created.GetProperty("code").GetString().ShouldBe(code);
        var features = created.GetProperty("features").EnumerateArray().Select(f => f.GetString()).ToList();
        features.ShouldContain("PRODUCTS"); // core features are always in
        features.ShouldContain("SALES");
        created.GetProperty("isDefault").GetBoolean().ShouldBeFalse();

        await platform.PostAsJsonAsync(U("/api/v1/platform/plans"),
                new { code, name = "Again", description = (string?)null, isDefault = false, features = Array.Empty<string>() }, Ct)
            .ShouldFailAsync(HttpStatusCode.Conflict, "conflict");

        var edited = await ReadAsync(await platform.PutAsJsonAsync(U($"/api/v1/platform/plans/{code}"),
            new { code = (string?)null, name = "Test plan 2", description = (string?)null, isDefault = false, features = new[] { "INVENTORY", "BATCH_TRACKING", "EXPIRY", "CUSTOMERS" } }, Ct));
        edited.GetProperty("name").GetString().ShouldBe("Test plan 2");
        var editedFeatures = edited.GetProperty("features").EnumerateArray().Select(f => f.GetString()).ToList();
        editedFeatures.ShouldContain("EXPIRY");
        editedFeatures.ShouldNotContain("SALES");

        // The default plan cannot be "un-defaulted" without choosing another.
        await platform.PutAsJsonAsync(U("/api/v1/platform/plans/STANDARD"),
                new { code = (string?)null, name = "Standard", description = (string?)null, isDefault = false, features = new[] { "INVENTORY" } }, Ct)
            .ShouldFailAsync(HttpStatusCode.UnprocessableEntity, "validation_failed");

        var tenant = await CreateTenantAsync(api);
        using var owner = api.ClientWith(tenant.AdminToken);
        (await owner.PostAsJsonAsync(U("/api/v1/platform/plans"),
            new { code = "HACK", name = "Hack", description = (string?)null, isDefault = true, features = Array.Empty<string>() }, Ct)).StatusCode.ShouldBe(HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task The_system_page_reports_a_healthy_database()
    {
        api.RequireDatabase();
        using var platform = api.ClientWith(api.SuperAdminToken);
        var status = await ReadAsync(await platform.GetAsync(U("/api/v1/platform/system"), Ct));
        status.GetProperty("database").GetProperty("ok").GetBoolean().ShouldBeTrue();
        status.GetProperty("database").GetProperty("sizeBytes").GetInt64().ShouldBeGreaterThan(0);
        status.GetProperty("appVersion").GetString().ShouldNotBeNullOrEmpty();
        status.GetProperty("messages").GetProperty("emailsWaiting").GetInt32().ShouldBeGreaterThanOrEqualTo(0);
    }
}
