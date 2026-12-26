using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Inventory.Application.Reports;
using Inventory.Domain.Tax;
using Inventory.IntegrationTests.Support;
using static Inventory.IntegrationTests.Support.Api;

namespace Inventory.IntegrationTests;

/// <summary>
/// Phase 7 reports and dashboard: the figures add up to the bills and stock behind them, and every report respects the
/// tenant, the user's branches, the business's features and the user's permissions (docs/design/07, Phase 7 exit test).
/// </summary>
public class ReportsTests(PostgresApi api)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    // Reports count days in the business's time zone (India), not UTC: the two dates differ from midnight to 05:30 IST.
    private static readonly string Today = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(DateTime.UtcNow, "Asia/Kolkata")).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    private sealed record Shop(TestTenant Tenant, HttpClient Owner, Guid WarehouseId, Guid BranchId, Dictionary<string, Guid> Units, Dictionary<string, Guid> Methods) : IDisposable
    {
        public void Dispose() => Owner.Dispose();
    }

    private async Task<Shop> ShopAsync()
    {
        var tenant = await CreateTenantAsync(api);
        var owner = api.ClientWith(tenant.AdminToken);
        var first14 = "27AAPFU0939F1Z";
        await ReadAsync(await owner.PutAsJsonAsync(U("/api/v1/settings/gst"),
            new { gstScheme = "regular", gstin = first14 + Gstin.CheckCharacter(first14), pan = "AAPFU0939F", stateCode = "27" }, Ct));
        var setup = await ReadAsync(await owner.GetAsync(U("/api/v1/sales/billing/setup"), Ct));
        var warehouse = setup.GetProperty("warehouses").EnumerateArray().First();
        var methods = setup.GetProperty("paymentMethods").EnumerateArray().ToDictionary(m => m.GetProperty("code").GetString()!, m => m.GetProperty("id").GetGuid());
        return new Shop(tenant, owner, warehouse.GetProperty("id").GetGuid(), warehouse.GetProperty("branchId").GetGuid(), await CatalogTests.UnitsAsync(owner), methods);
    }

    /// <summary>A product priced including 18% GST, with opening stock.</summary>
    private static async Task<Guid> ProductAsync(Shop shop, string name, decimal price, decimal cost, decimal stock, decimal? minStock = null)
    {
        var id = (await ReadAsync(await shop.Owner.PostAsJsonAsync(U("/api/v1/products"), new
        {
            name, baseUnitId = shop.Units["PCS"], purchasePrice = cost, sellingPrice = price, gstRate = 18m, priceIncludesTax = true, minStockLevel = minStock,
        }, Ct), HttpStatusCode.Created)).GetProperty("id").GetGuid();
        await ReadAsync(await shop.Owner.PostAsJsonAsync(U("/api/v1/inventory/adjustments"), new
        {
            type = "opening", warehouseId = shop.WarehouseId, reason = "Opening", requestId = Guid.NewGuid(),
            lines = new[] { new { productId = id, quantity = stock, unitCost = cost } },
        }, Ct), HttpStatusCode.Created);
        return id;
    }

    private static async Task<JsonElement> SellAsync(Shop shop, object[] lines, object[]? payments = null, Guid? customerId = null) =>
        await ReadAsync(await shop.Owner.PostAsJsonAsync(U("/api/v1/sales/invoices"), new
        {
            clientTransactionId = Guid.NewGuid(), warehouseId = shop.WarehouseId, customerId, lines, payments = payments ?? [],
        }, Ct), HttpStatusCode.Created);

    private static async Task<JsonElement> ReportAsync(HttpClient client, string code, string query = "") =>
        await ReadAsync(await client.GetAsync(U($"/api/v1/reports/{code}{(query.Length > 0 ? "?" + query : "")}"), Ct));

    private static JsonElement Row(JsonElement report, string key, string value) =>
        report.GetProperty("rows").EnumerateArray().Single(r => r.GetProperty(key).GetString() == value);

    /// <summary>Sold: soap 2 (cash) + 1 (credit), tea 1 (credit), soap 1 on a cancelled bill; biscuits never sold.</summary>
    private async Task<(Shop Shop, Guid Soap, Guid Tea, Guid Biscuits, Guid Customer)> TradedShopAsync()
    {
        var shop = await ShopAsync();
        var soap = await ProductAsync(shop, "Soap", price: 118m, cost: 80m, stock: 10m, minStock: 2m);
        var tea = await ProductAsync(shop, "Tea", price: 59m, cost: 30m, stock: 3m, minStock: 5m);
        var biscuits = await ProductAsync(shop, "Biscuits", price: 23.6m, cost: 15m, stock: 4m);
        var customer = (await ReadAsync(await shop.Owner.PostAsJsonAsync(U("/api/v1/customers"), new { name = "Asha Traders", phone = "9876543210", creditLimit = 5000m }, Ct),
            HttpStatusCode.Created)).GetProperty("id").GetGuid();

        await SellAsync(shop, [new { productId = soap, quantity = 2m }], [new { paymentMethodId = shop.Methods["CASH"], amount = 236m }]);
        await SellAsync(shop, [new { productId = soap, quantity = 1m }, new { productId = tea, quantity = 1m }], customerId: customer);
        var wrong = await SellAsync(shop, [new { productId = soap, quantity = 1m }], customerId: customer);
        await ReadAsync(await shop.Owner.PostAsJsonAsync(U($"/api/v1/sales/invoices/{wrong.GetProperty("id").GetGuid()}/cancel"), new { reason = "Wrong bill" }, Ct));
        return (shop, soap, tea, biscuits, customer);
    }

    [Fact]
    public async Task Sales_and_customer_reports_add_up_to_the_bills()
    {
        api.RequireDatabase();
        var (shop, _, _, _, customer) = await TradedShopAsync();
        using var _shop = shop;

        // Two issued bills: 236 (cash) and 177 (credit); taxable 200 + 150, GST 63, cost 3 × 80 + 30 = 270.
        var daily = await ReportAsync(shop.Owner, ReportCodes.SalesDaily);
        var day = daily.GetProperty("rows").EnumerateArray().Single();
        day.GetProperty("period").GetString().ShouldBe(Today);
        day.GetProperty("bills").GetInt32().ShouldBe(2);
        day.GetProperty("cancelled").GetInt32().ShouldBe(1);
        day.GetProperty("taxable").GetDecimal().ShouldBe(350m);
        day.GetProperty("gst").GetDecimal().ShouldBe(63m);
        day.GetProperty("total").GetDecimal().ShouldBe(413m);
        day.GetProperty("due").GetDecimal().ShouldBe(177m);
        day.GetProperty("cost").GetDecimal().ShouldBe(270m);
        day.GetProperty("profit").GetDecimal().ShouldBe(80m);
        daily.GetProperty("totals").GetProperty("total").GetDecimal().ShouldBe(413m);

        foreach (var code in new[] { ReportCodes.SalesWeekly, ReportCodes.SalesMonthly, ReportCodes.SalesYearly })
        {
            (await ReportAsync(shop.Owner, code)).GetProperty("totals").GetProperty("total").GetDecimal().ShouldBe(413m, code);
        }

        // Nothing before today in the period filter.
        var yesterday = DateOnly.Parse(Today, CultureInfo.InvariantCulture).AddDays(-1).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        (await ReportAsync(shop.Owner, ReportCodes.SalesDaily, $"from={yesterday}&to={yesterday}")).GetProperty("rows").GetArrayLength().ShouldBe(0);
        await shop.Owner.GetAsync(U($"/api/v1/reports/{ReportCodes.SalesDaily}?from={Today}&to={yesterday}"), Ct).ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");

        var byProduct = await ReportAsync(shop.Owner, ReportCodes.SalesByProduct);
        byProduct.GetProperty("rows")[0].GetProperty("product").GetString().ShouldBe("Soap");
        Row(byProduct, "product", "Soap").GetProperty("quantity").GetDecimal().ShouldBe(3m);
        Row(byProduct, "product", "Soap").GetProperty("bills").GetInt32().ShouldBe(2);
        Row(byProduct, "product", "Tea").GetProperty("total").GetDecimal().ShouldBe(59m);
        byProduct.GetProperty("totals").GetProperty("profit").GetDecimal().ShouldBe(80m);
        (await ReportAsync(shop.Owner, ReportCodes.SalesByProduct, "q=tea")).GetProperty("rows").GetArrayLength().ShouldBe(1);

        var collection = await ReportAsync(shop.Owner, ReportCodes.PaymentCollection);
        collection.GetProperty("rows").GetArrayLength().ShouldBe(1);
        collection.GetProperty("totals").GetProperty("amount").GetDecimal().ShouldBe(236m);
        collection.GetProperty("summary")[0].GetProperty("value").GetDecimal().ShouldBe(236m);

        var gst = await ReportAsync(shop.Owner, ReportCodes.GstSummary);
        var rate = gst.GetProperty("rows").EnumerateArray().Single();
        rate.GetProperty("rate").GetDecimal().ShouldBe(18m);
        rate.GetProperty("type").GetString().ShouldBe("B2C");
        rate.GetProperty("taxable").GetDecimal().ShouldBe(350m);
        rate.GetProperty("cgst").GetDecimal().ShouldBe(31.5m);
        rate.GetProperty("sgst").GetDecimal().ShouldBe(31.5m);
        rate.GetProperty("tax").GetDecimal().ShouldBe(63m);

        var outstanding = await ReportAsync(shop.Owner, ReportCodes.CustomerOutstanding);
        var debtor = outstanding.GetProperty("rows").EnumerateArray().Single();
        debtor.GetProperty("customerId").GetGuid().ShouldBe(customer);
        debtor.GetProperty("age0").GetDecimal().ShouldBe(177m);
        debtor.GetProperty("total").GetDecimal().ShouldBe(177m);

        await shop.Owner.GetAsync(U($"/api/v1/reports/{ReportCodes.CustomerLedger}"), Ct).ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");
        var ledger = await ReportAsync(shop.Owner, ReportCodes.CustomerLedger, $"customerId={customer}");
        ledger.GetProperty("rows").EnumerateArray().Select(r => r.GetProperty("type").GetString()).ShouldBe(["Bill", "Bill", "Bill cancelled"]);
        ledger.GetProperty("totals").GetProperty("debit").GetDecimal().ShouldBe(295m);
        ledger.GetProperty("totals").GetProperty("credit").GetDecimal().ShouldBe(118m);
        ledger.GetProperty("summary").EnumerateArray().Single(f => f.GetProperty("label").GetString() == "Closing balance").GetProperty("value").GetDecimal().ShouldBe(177m);

        var dashboard = await ReadAsync(await shop.Owner.GetAsync(U("/api/v1/dashboard"), Ct));
        dashboard.GetProperty("todaySales").GetProperty("amount").GetDecimal().ShouldBe(413m);
        dashboard.GetProperty("todaySales").GetProperty("bills").GetInt32().ShouldBe(2);
        dashboard.GetProperty("monthGrossProfit").GetDecimal().ShouldBe(80m);
        dashboard.GetProperty("customerDues").GetDecimal().ShouldBe(177m);
        dashboard.GetProperty("customersWithDues").GetInt32().ShouldBe(1);
        dashboard.GetProperty("lowStock").GetInt32().ShouldBe(1);
        dashboard.GetProperty("products").GetInt32().ShouldBe(3);
        var trends = dashboard.GetProperty("salesTrends");
        trends.GetProperty("daily").GetArrayLength().ShouldBe(14);
        trends.GetProperty("daily")[13].GetProperty("amount").GetDecimal().ShouldBe(413m);
        trends.GetProperty("weekly").GetArrayLength().ShouldBe(8);
        trends.GetProperty("monthly")[5].GetProperty("amount").GetDecimal().ShouldBe(413m);
        dashboard.GetProperty("weekSales").GetProperty("amount").GetDecimal().ShouldBe(413m);
        dashboard.GetProperty("yearSales").GetProperty("amount").GetDecimal().ShouldBe(413m);
        dashboard.GetProperty("healthyStock").GetInt32().ShouldBe(2);
        dashboard.GetProperty("stockAlerts").EnumerateArray().Single().GetProperty("name").GetString().ShouldBe("Tea");
        dashboard.GetProperty("topProducts")[0].GetProperty("available").GetDecimal().ShouldBe(7m);
        dashboard.GetProperty("topProducts")[0].GetProperty("sellingPrice").GetDecimal().ShouldBe(118m);
        dashboard.GetProperty("topProducts")[0].GetProperty("name").GetString().ShouldBe("Soap");
    }

    [Fact]
    public async Task Stock_and_performance_reports_follow_the_ledger()
    {
        api.RequireDatabase();
        var (shop, _, _, _, _) = await TradedShopAsync();
        using var _shop = shop;

        var availability = await ReportAsync(shop.Owner, ReportCodes.StockAvailability);
        Row(availability, "product", "Soap").GetProperty("available").GetDecimal().ShouldBe(7m);
        Row(availability, "product", "Tea").GetProperty("status").GetString().ShouldBe("Low");

        var low = await ReportAsync(shop.Owner, ReportCodes.LowStock);
        var tea = low.GetProperty("rows").EnumerateArray().Single();
        tea.GetProperty("product").GetString().ShouldBe("Tea");
        tea.GetProperty("shortfall").GetDecimal().ShouldBe(3m);

        var movement = await ReportAsync(shop.Owner, ReportCodes.StockMovement);
        var soap = Row(movement, "product", "Soap");
        soap.GetProperty("opening").GetDecimal().ShouldBe(0m);
        soap.GetProperty("in").GetDecimal().ShouldBe(10m);
        soap.GetProperty("sold").GetDecimal().ShouldBe(3m);
        soap.GetProperty("closing").GetDecimal().ShouldBe(7m);
        var tomorrow = DateOnly.Parse(Today, CultureInfo.InvariantCulture).AddDays(1).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        Row(await ReportAsync(shop.Owner, ReportCodes.StockMovement, $"from={tomorrow}&to={tomorrow}"), "product", "Soap").GetProperty("opening").GetDecimal().ShouldBe(7m);

        var valuation = await ReportAsync(shop.Owner, ReportCodes.InventoryValuation);
        valuation.GetProperty("totals").GetProperty("value").GetDecimal().ShouldBe((7 * 80m) + (2 * 30m) + (4 * 15m));
        valuation.GetProperty("rows")[0].GetProperty("product").GetString().ShouldBe("Soap");

        // Product performance needs Advanced Reports, which the default plan leaves off.
        await shop.Owner.GetAsync(U($"/api/v1/reports/{ReportCodes.FastMoving}"), Ct).ShouldFailAsync(HttpStatusCode.Forbidden, "feature_disabled");
        await SetFeatureAsync(api, shop.Tenant.Id, "ADVANCED_REPORTS", enable: true);
        var fast = await ReportAsync(shop.Owner, ReportCodes.FastMoving);
        fast.GetProperty("rows").EnumerateArray().Select(r => r.GetProperty("product").GetString()).ShouldBe(["Soap", "Tea"]);
        fast.GetProperty("rows")[0].GetProperty("perDay").GetDecimal().ShouldBe(0.1m);
        fast.GetProperty("days").GetInt32().ShouldBe(30);
        (await ReportAsync(shop.Owner, ReportCodes.SlowMoving)).GetProperty("rows")[0].GetProperty("product").GetString().ShouldBe("Tea");
        var dead = await ReportAsync(shop.Owner, ReportCodes.DeadStock);
        dead.GetProperty("rows").EnumerateArray().Single().GetProperty("product").GetString().ShouldBe("Biscuits");
        dead.GetProperty("rows")[0].GetProperty("value").GetDecimal().ShouldBe(60m);
        await shop.Owner.GetAsync(U($"/api/v1/reports/{ReportCodes.DeadStock}?days=0"), Ct).ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");
    }

    [Fact]
    public async Task Every_report_respects_permissions_features_branches_and_tenants()
    {
        api.RequireDatabase();
        var (shop, _, _, _, customer) = await TradedShopAsync();
        using var _shop = shop;
        await SetFeatureAsync(api, shop.Tenant.Id, "ADVANCED_REPORTS", enable: true);
        string QueryFor(string code) => code == ReportCodes.CustomerLedger ? $"customerId={customer}" : "";

        // The owner opens every report; the catalogue lists them all.
        var catalogue = await ReadAsync(await shop.Owner.GetAsync(U("/api/v1/reports"), Ct));
        catalogue.GetProperty("reports").EnumerateArray().Select(r => r.GetProperty("code").GetString()).ShouldBe(ReportCatalog.All.Select(r => r.Code), ignoreOrder: true);
        foreach (var report in ReportCatalog.All)
        {
            (await ReportAsync(shop.Owner, report.Code, QueryFor(report.Code))).GetProperty("code").GetString().ShouldBe(report.Code);
        }

        // Staff hold no report permission: the catalogue and every report are refused; the dashboard shows no sales.
        var (_, staffToken) = await CreateUserAsync(api, shop.Tenant, [shop.BranchId], "STAFF");
        using var staff = api.ClientWith(staffToken);
        await staff.GetAsync(U("/api/v1/reports"), Ct).ShouldFailAsync(HttpStatusCode.Forbidden, "permission_denied");
        foreach (var report in ReportCatalog.All)
        {
            await staff.GetAsync(U($"/api/v1/reports/{report.Code}?{QueryFor(report.Code)}"), Ct).ShouldFailAsync(HttpStatusCode.Forbidden, "permission_denied");
        }

        var staffBoard = await ReadAsync(await staff.GetAsync(U("/api/v1/dashboard"), Ct));
        staffBoard.GetProperty("todaySales").ValueKind.ShouldBe(JsonValueKind.Null);
        staffBoard.GetProperty("stockValue").ValueKind.ShouldBe(JsonValueKind.Null);

        // An accountant sees sales but not stock reports, and no cost or profit.
        var (_, accountantToken) = await CreateUserAsync(api, shop.Tenant, [shop.BranchId], "ACCOUNTANT");
        using var accountant = api.ClientWith(accountantToken);
        var theirs = (await ReadAsync(await accountant.GetAsync(U("/api/v1/reports"), Ct))).GetProperty("reports").EnumerateArray()
            .Select(r => r.GetProperty("code").GetString()).ToList();
        theirs.ShouldContain(ReportCodes.SalesDaily);
        theirs.ShouldNotContain(ReportCodes.InventoryValuation);
        await accountant.GetAsync(U($"/api/v1/reports/{ReportCodes.InventoryValuation}"), Ct).ShouldFailAsync(HttpStatusCode.Forbidden, "permission_denied");
        var sales = await ReportAsync(accountant, ReportCodes.SalesDaily);
        sales.GetProperty("totals").GetProperty("total").GetDecimal().ShouldBe(413m);
        sales.GetProperty("columns").EnumerateArray().Select(c => c.GetProperty("key").GetString()).ShouldNotContain("profit");

        // An accountant of no branch sees nothing.
        var (_, elsewhereToken) = await CreateUserAsync(api, shop.Tenant, [], "ACCOUNTANT");
        using var elsewhere = api.ClientWith(elsewhereToken);
        (await ReportAsync(elsewhere, ReportCodes.SalesDaily)).GetProperty("rows").GetArrayLength().ShouldBe(0);
        (await ReportAsync(elsewhere, ReportCodes.PaymentCollection)).GetProperty("rows").GetArrayLength().ShouldBe(0);
        (await ReportAsync(elsewhere, ReportCodes.CustomerOutstanding)).GetProperty("rows").GetArrayLength().ShouldBe(0);

        // GST reports need GST.
        await SetFeatureAsync(api, shop.Tenant.Id, "GST", enable: false, cascade: true);
        await shop.Owner.GetAsync(U($"/api/v1/reports/{ReportCodes.GstSummary}"), Ct).ShouldFailAsync(HttpStatusCode.Forbidden, "feature_disabled");

        // Another business sees none of it, and cannot name this one's customer or warehouse.
        using var other = await ShopAsync();
        await SetFeatureAsync(api, other.Tenant.Id, "ADVANCED_REPORTS", enable: true);
        foreach (var report in ReportCatalog.All.Where(r => r.Code != ReportCodes.CustomerLedger))
        {
            (await ReportAsync(other.Owner, report.Code)).GetProperty("rows").EnumerateArray()
                .Where(r => r.TryGetProperty("product", out _) || r.TryGetProperty("customer", out _)).ShouldBeEmpty(report.Code);
        }

        await other.Owner.GetAsync(U($"/api/v1/reports/{ReportCodes.CustomerLedger}?customerId={customer}"), Ct).ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");
        await other.Owner.GetAsync(U($"/api/v1/reports/{ReportCodes.SalesDaily}?warehouseId={shop.WarehouseId}"), Ct).ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");
        (await ReadAsync(await other.Owner.GetAsync(U("/api/v1/dashboard"), Ct))).GetProperty("todaySales").GetProperty("amount").GetDecimal().ShouldBe(0m);
    }
}
