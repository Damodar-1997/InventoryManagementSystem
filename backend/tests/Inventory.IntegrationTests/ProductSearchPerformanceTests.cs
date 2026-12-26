using System.Diagnostics;
using Inventory.IntegrationTests.Support;
using Npgsql;
using static Inventory.IntegrationTests.Support.Api;

namespace Inventory.IntegrationTests;

/// <summary>
/// Phase 2 exit criterion: product search answers in under 150 ms with 50,000 products in the business
/// (docs/design/07-roadmap.md). Measured through the API, so the time includes the permission and feature checks,
/// row-level security, the count and the page query. Set IMS_PERF_REPORT to a file path to get the timings written there.
/// </summary>
public class ProductSearchPerformanceTests(PostgresApi api)
{
    private const int ProductCount = 50_000;
    private const double BudgetMs = 150;
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Search_stays_under_150_ms_with_50000_products()
    {
        api.RequireDatabase();
        var tenant = await CreateTenantAsync(api);
        using var owner = api.ClientWith(tenant.AdminToken);
        var pcs = (await CatalogTests.UnitsAsync(owner))["PCS"];
        await SeedAsync(tenant.Id, pcs);

        // Name substring (1 in 20 rows), SKU fragment, rare word, exact barcode, a lookup, and a sorted first page.
        string[] urls =
        [
            "/api/v1/products?q=basmati",
            "/api/v1/products?q=SKU-0421",
            "/api/v1/products?q=zafran",
            "/api/v1/products?q=2000000123457",
            "/api/v1/products/lookup?q=toor",
            "/api/v1/products?sort=-price",
        ];

        var report = new List<string>();
        var medians = new List<double>();
        foreach (var url in urls)
        {
            for (var warm = 0; warm < 3; warm++)
            {
                await ReadAsync(await owner.GetAsync(U(url), Ct));
            }

            var times = new List<double>();
            for (var run = 0; run < 15; run++)
            {
                var watch = Stopwatch.StartNew();
                await ReadAsync(await owner.GetAsync(U(url), Ct));
                times.Add(watch.Elapsed.TotalMilliseconds);
            }

            times.Sort();
            medians.Add(times[times.Count / 2]);
            report.Add($"{url}: median {times[times.Count / 2]:F1} ms, worst {times[^1]:F1} ms");
        }

        if (Environment.GetEnvironmentVariable("IMS_PERF_REPORT") is { Length: > 0 } path)
        {
            await File.WriteAllLinesAsync(path, report, Ct);
        }

        medians.Max().ShouldBeLessThan(BudgetMs, string.Join(Environment.NewLine, report));
        (await ReadAsync(await owner.GetAsync(U("/api/v1/products?q=basmati"), Ct))).GetProperty("totalCount").GetInt64().ShouldBe(ProductCount / 20);
        (await ReadAsync(await owner.GetAsync(U("/api/v1/products?q=2000000123457"), Ct))).Items().Single().GetProperty("sku").GetString().ShouldBe("SKU-12345");
    }

    /// <summary>Bulk insert straight into the tables (as the business, so row-level security applies), then ANALYZE.</summary>
    private async Task SeedAsync(Guid tenantId, Guid unitId)
    {
        await using var connection = new NpgsqlConnection(api.OwnerConnectionString);
        await connection.OpenAsync(Ct);
        await using var command = connection.CreateCommand();
        command.CommandTimeout = 300;
        command.CommandText = """
            SELECT set_config('app.tenant_id', @tenant::text, false);

            INSERT INTO catalog.products (id, tenant_id, sku, name, base_unit_id, purchase_price, selling_price, mrp,
                                          price_includes_tax, gst_rate, tracking_mode, track_expiry, status, created_at)
            SELECT gen_random_uuid(), @tenant, 'SKU-' || lpad(i::text, 5, '0'),
                   (ARRAY['Basmati Rice','Toor Dal','Sunflower Oil','Wheat Atta','Sugar','Tea Leaves','Coffee Powder',
                          'Moong Dal','Chana Dal','Poha','Rava','Besan','Jaggery','Salt','Turmeric','Chilli Powder',
                          'Coriander','Cumin','Mustard Seeds','Ghee'])[1 + i % 20]
                     || ' ' || (1 + i % 7) || ' kg pack ' || i
                     || CASE WHEN i % 5000 = 0 THEN ' zafran' ELSE '' END,
                   @unit, 50 + i % 500, 60 + i % 600, 70 + i % 700, true, 5, 'none', false,
                   CASE WHEN i % 50 = 0 THEN 'inactive' ELSE 'active' END, now()
            FROM generate_series(1, @count) AS i;

            INSERT INTO catalog.product_barcodes (id, tenant_id, product_id, barcode, symbology, is_primary)
            SELECT gen_random_uuid(), @tenant, p.id, '20' || lpad(substr(p.sku, 5), 10, '0') || '7', 'code128', true
            FROM catalog.products p WHERE p.tenant_id = @tenant;

            ANALYZE catalog.products;
            ANALYZE catalog.product_barcodes;
            """;
        command.Parameters.AddWithValue("tenant", tenantId);
        command.Parameters.AddWithValue("unit", unitId);
        command.Parameters.AddWithValue("count", ProductCount);
        await command.ExecuteNonQueryAsync(Ct);
    }
}
