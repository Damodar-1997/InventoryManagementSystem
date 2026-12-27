using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Inventory.IntegrationTests.Support;
using Npgsql;
using static Inventory.IntegrationTests.Support.Api;

namespace Inventory.IntegrationTests;

/// <summary>Phase 3 (Inventory): posting, the ledger = balance invariant, negative stock, adjustments, counts, batches.</summary>
public class InventoryTests(PostgresApi api)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private sealed record Shop(TestTenant Tenant, HttpClient Owner, Guid WarehouseId, Guid BranchId, Dictionary<string, Guid> Units) : IDisposable
    {
        public void Dispose() => Owner.Dispose();
    }

    private async Task<Shop> ShopAsync(string? planCode = null)
    {
        var tenant = await CreateTenantAsync(api, planCode);
        var owner = api.ClientWith(tenant.AdminToken);
        var warehouses = await ReadAsync(await owner.GetAsync(U("/api/v1/inventory/warehouses"), Ct));
        var first = warehouses.EnumerateArray().First();
        return new Shop(tenant, owner, first.GetProperty("id").GetGuid(), first.GetProperty("branchId").GetGuid(), await CatalogTests.UnitsAsync(owner));
    }

    private static async Task<Guid> ProductAsync(Shop shop, string name, decimal? purchasePrice = 100m, decimal? minStock = null, string tracking = "none",
        bool trackExpiry = false, object[]? units = null)
    {
        var product = await ReadAsync(await shop.Owner.PostAsJsonAsync(U("/api/v1/products"), new
        {
            name,
            baseUnitId = shop.Units["PCS"],
            purchasePrice,
            sellingPrice = 150m,
            gstRate = 5m,
            minStockLevel = minStock,
            trackingMode = tracking,
            trackExpiry,
            units,
        }, Ct), HttpStatusCode.Created);
        return product.GetProperty("id").GetGuid();
    }

    private static object Adjustment(Shop shop, string type, params object[] lines) =>
        new { type, warehouseId = shop.WarehouseId, reason = "Test " + type, requestId = Guid.NewGuid(), lines };

    private static object Line(Guid productId, decimal quantity, decimal? unitCost = null, Guid? unitId = null, string? batchNo = null, DateOnly? expiryDate = null, Guid? batchId = null) =>
        new { productId, quantity, unitCost, unitId, batchNo, expiryDate, batchId };

    private static async Task<JsonElement> PostAsync(HttpClient client, object body, HttpStatusCode expected = HttpStatusCode.Created) =>
        await ReadAsync(await client.PostAsJsonAsync(U("/api/v1/inventory/adjustments"), body, Ct), expected);

    private static async Task<JsonElement> StockAsync(HttpClient client, Guid productId) =>
        await ReadAsync(await client.GetAsync(U($"/api/v1/inventory/products/{productId}/stock"), Ct));

    private static async Task<JsonElement> ReconcileAsync(HttpClient client) =>
        await ReadAsync(await client.GetAsync(U("/api/v1/inventory/reconciliation"), Ct));

    [Fact]
    public async Task Twenty_parallel_issues_against_ten_in_stock_exactly_ten_succeed()
    {
        // Critical test #9 (docs/design/09): balances are locked row by row, so stock never goes below zero.
        using var shop = await ShopAsync();
        var product = await ProductAsync(shop, "Parallel Soap");
        await PostAsync(shop.Owner, Adjustment(shop, "opening", Line(product, 10, 20m)));

        var attempts = Enumerable.Range(0, 20).Select(async _ =>
        {
            using var client = api.ClientWith(shop.Tenant.AdminToken);
            return await client.PostAsJsonAsync(U("/api/v1/inventory/adjustments"), Adjustment(shop, "stock_out", Line(product, 1)), Ct);
        }).ToList();
        var responses = await Task.WhenAll(attempts);

        responses.Count(r => r.StatusCode == HttpStatusCode.Created).ShouldBe(10);
        foreach (var refused in responses.Where(r => r.StatusCode != HttpStatusCode.Created))
        {
            var problem = await ReadAsync(refused, HttpStatusCode.Conflict);
            problem.GetProperty("code").GetString().ShouldBe("insufficient_stock");
        }

        var stock = await StockAsync(shop.Owner, product);
        stock.GetProperty("onHand").GetDecimal().ShouldBe(0m);
        stock.GetProperty("level").GetString().ShouldBe("out");

        var movements = await ReadAsync(await shop.Owner.GetAsync(U($"/api/v1/inventory/movements?productId={product}&pageSize=100"), Ct));
        movements.GetProperty("totalCount").GetInt64().ShouldBe(11);
        (await ReconcileAsync(shop.Owner)).GetProperty("mismatches").GetArrayLength().ShouldBe(0);
    }

    [Fact]
    public async Task Ledger_always_equals_balance_and_the_database_agrees()
    {
        using var shop = await ShopAsync();
        var a = await ProductAsync(shop, "Ledger A");
        var b = await ProductAsync(shop, "Ledger B");
        await PostAsync(shop.Owner, Adjustment(shop, "opening", Line(a, 50, 10m), Line(b, 5, 2m)));
        await PostAsync(shop.Owner, Adjustment(shop, "stock_in", Line(a, 25, 16m)));
        await PostAsync(shop.Owner, Adjustment(shop, "damage", Line(a, 3)));
        await PostAsync(shop.Owner, Adjustment(shop, "correction", Line(b, -2), Line(a, 1)));
        var issue = await PostAsync(shop.Owner, Adjustment(shop, "stock_out", Line(a, 10)));
        await ReadAsync(await shop.Owner.PostAsJsonAsync(U($"/api/v1/inventory/adjustments/{issue.GetProperty("id").GetGuid()}/cancel"), new { reason = "Entered twice" }, Ct));

        var result = await ReconcileAsync(shop.Owner);
        result.GetProperty("balancesChecked").GetInt32().ShouldBe(2);
        result.GetProperty("mismatches").GetArrayLength().ShouldBe(0);
        (await StockAsync(shop.Owner, a)).GetProperty("onHand").GetDecimal().ShouldBe(73m);
        (await StockAsync(shop.Owner, b)).GetProperty("onHand").GetDecimal().ShouldBe(3m);

        // The same invariant checked straight in the database, and every balance_after matches the running sum.
        await using var connection = new NpgsqlConnection(api.OwnerConnectionString);
        await connection.OpenAsync(Ct);
        await using var check = new NpgsqlCommand("""
            SELECT
              (SELECT count(*) FROM inventory.stock_balances s WHERE s.tenant_id = @t AND s.qty_on_hand <>
                 (SELECT coalesce(sum(x.quantity), 0) FROM inventory.stock_transactions x
                   WHERE x.tenant_id = s.tenant_id AND x.warehouse_id = s.warehouse_id AND x.product_id = s.product_id
                     AND x.batch_id IS NOT DISTINCT FROM s.batch_id)),
              (SELECT count(*) FROM (
                 SELECT balance_after, sum(quantity) OVER (PARTITION BY warehouse_id, product_id, batch_id ORDER BY created_at, id) AS running
                   FROM inventory.stock_transactions WHERE tenant_id = @t) r WHERE r.balance_after <> r.running)
            """, connection);
        check.Parameters.AddWithValue("t", shop.Tenant.Id);
        await using var reader = await check.ExecuteReaderAsync(Ct);
        (await reader.ReadAsync(Ct)).ShouldBeTrue();
        reader.GetInt64(0).ShouldBe(0);
        reader.GetInt64(1).ShouldBe(0);
    }

    [Fact]
    public async Task Negative_stock_is_refused_unless_the_business_allows_it()
    {
        using var shop = await ShopAsync();
        var product = await ProductAsync(shop, "Negative Tea");
        await PostAsync(shop.Owner, Adjustment(shop, "opening", Line(product, 2, 5m)));

        var refused = await ReadAsync(await shop.Owner.PostAsJsonAsync(U("/api/v1/inventory/adjustments"), Adjustment(shop, "stock_out", Line(product, 3)), Ct), HttpStatusCode.Conflict);
        refused.GetProperty("code").GetString().ShouldBe("insufficient_stock");
        var shortage = refused.GetProperty("shortages").EnumerateArray().Single();
        shortage.GetProperty("available").GetDecimal().ShouldBe(2m);
        shortage.GetProperty("requested").GetDecimal().ShouldBe(3m);
        (await StockAsync(shop.Owner, product)).GetProperty("onHand").GetDecimal().ShouldBe(2m);

        (await ReadAsync(await shop.Owner.GetAsync(U("/api/v1/inventory/settings"), Ct))).GetProperty("allowNegativeStock").GetBoolean().ShouldBeFalse();
        await ReadAsync(await shop.Owner.PutAsJsonAsync(U("/api/v1/inventory/settings"), new { allowNegativeStock = true }, Ct));
        await PostAsync(shop.Owner, Adjustment(shop, "stock_out", Line(product, 3)));
        (await StockAsync(shop.Owner, product)).GetProperty("onHand").GetDecimal().ShouldBe(-1m);
        (await ReconcileAsync(shop.Owner)).GetProperty("mismatches").GetArrayLength().ShouldBe(0);
    }

    [Fact]
    public async Task Weighted_average_cost_and_pack_units_convert_to_the_base_unit()
    {
        using var shop = await ShopAsync();
        var product = await ProductAsync(shop, "Biscuits", purchasePrice: 10m, minStock: 30m,
            units: [new { unitId = shop.Units["BOX"], conversionFactor = 12m, sellingPrice = (decimal?)null, isDefaultSale = false, isDefaultPurchase = false }]);

        await PostAsync(shop.Owner, Adjustment(shop, "opening", Line(product, 10, 10m)));
        // Two boxes of 12 at 144 a box: 24 pieces at 12 each.
        var received = await PostAsync(shop.Owner, Adjustment(shop, "stock_in", Line(product, 2, 144m, shop.Units["BOX"])));
        var line = received.GetProperty("lines").EnumerateArray().Single();
        line.GetProperty("quantity").GetDecimal().ShouldBe(24m);
        line.GetProperty("unitCost").GetDecimal().ShouldBe(12m);
        line.GetProperty("enteredUnitCode").GetString().ShouldBe("BOX");

        var stock = await StockAsync(shop.Owner, product);
        stock.GetProperty("onHand").GetDecimal().ShouldBe(34m);
        // (10 Ã— 10 + 24 Ã— 12) / 34 = 11.4118
        stock.GetProperty("positions")[0].GetProperty("averageCost").GetDecimal().ShouldBe(11.4118m);
        stock.GetProperty("level").GetString().ShouldBe("ok");

        await PostAsync(shop.Owner, Adjustment(shop, "stock_out", Line(product, 5)));
        stock = await StockAsync(shop.Owner, product);
        stock.GetProperty("level").GetString().ShouldBe("low");
        stock.GetProperty("positions")[0].GetProperty("averageCost").GetDecimal().ShouldBe(11.4118m);

        var low = await ReadAsync(await shop.Owner.GetAsync(U("/api/v1/inventory/stock?level=low"), Ct));
        low.GetProperty("items").EnumerateArray().Select(r => r.GetProperty("productId").GetGuid()).ShouldContain(product);

        // Half a box is 6 pieces; a quantity the base unit cannot hold is refused.
        await shop.Owner.PostAsJsonAsync(U("/api/v1/inventory/adjustments"), Adjustment(shop, "stock_out", Line(product, 0.0001m, unitId: shop.Units["BOX"])), Ct)
            .ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");
    }

    [Fact]
    public async Task Stock_card_shows_opening_in_out_closing_and_running_balance()
    {
        using var shop = await ShopAsync();
        var product = await ProductAsync(shop, "Card Pen");
        await PostAsync(shop.Owner, Adjustment(shop, "opening", Line(product, 20, 5m)));
        await PostAsync(shop.Owner, Adjustment(shop, "stock_out", Line(product, 4)));
        await PostAsync(shop.Owner, Adjustment(shop, "stock_in", Line(product, 6, 5m)));

        var card = await ReadAsync(await shop.Owner.GetAsync(U($"/api/v1/inventory/products/{product}/card?pageSize=2"), Ct));
        card.GetProperty("opening").GetDecimal().ShouldBe(0m);
        card.GetProperty("quantityIn").GetDecimal().ShouldBe(26m);
        card.GetProperty("quantityOut").GetDecimal().ShouldBe(4m);
        card.GetProperty("closing").GetDecimal().ShouldBe(22m);
        var first = card.GetProperty("movements").GetProperty("items").EnumerateArray().Select(m => m.GetProperty("runningBalance").GetDecimal()).ToList();
        first.ShouldBe([22m, 16m]);

        var second = await ReadAsync(await shop.Owner.GetAsync(U($"/api/v1/inventory/products/{product}/card?pageSize=2&page=2"), Ct));
        second.GetProperty("movements").GetProperty("items").EnumerateArray().Single().GetProperty("runningBalance").GetDecimal().ShouldBe(20m);
    }

    [Fact]
    public async Task Cancelling_reverses_the_movements_once_and_never_deletes()
    {
        using var shop = await ShopAsync();
        var product = await ProductAsync(shop, "Cancel Oil");
        var opening = await PostAsync(shop.Owner, Adjustment(shop, "opening", Line(product, 8, 30m)));
        var id = opening.GetProperty("id").GetGuid();

        await shop.Owner.PostAsJsonAsync(U($"/api/v1/inventory/adjustments/{id}/cancel"), new { reason = "" }, Ct).ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");
        var cancelled = await ReadAsync(await shop.Owner.PostAsJsonAsync(U($"/api/v1/inventory/adjustments/{id}/cancel"), new { reason = "Wrong product" }, Ct));
        cancelled.GetProperty("status").GetString().ShouldBe("cancelled");
        await shop.Owner.PostAsJsonAsync(U($"/api/v1/inventory/adjustments/{id}/cancel"), new { reason = "Again" }, Ct)
            .ShouldFailAsync(HttpStatusCode.Conflict, "invalid_status_transition");

        (await StockAsync(shop.Owner, product)).GetProperty("onHand").GetDecimal().ShouldBe(0m);
        var movements = await ReadAsync(await shop.Owner.GetAsync(U($"/api/v1/inventory/movements?productId={product}"), Ct));
        var rows = movements.GetProperty("items").EnumerateArray().ToList();
        rows.Count.ShouldBe(2);
        rows[0].GetProperty("isReversal").GetBoolean().ShouldBeTrue();
        rows[0].GetProperty("quantity").GetDecimal().ShouldBe(-8m);
        rows[0].GetProperty("unitCost").GetDecimal().ShouldBe(30m);
    }

    [Fact]
    public async Task Cancelling_a_receipt_whose_stock_was_used_is_refused()
    {
        using var shop = await ShopAsync();
        var product = await ProductAsync(shop, "Used Flour");
        var received = await PostAsync(shop.Owner, Adjustment(shop, "stock_in", Line(product, 5, 40m)));
        await PostAsync(shop.Owner, Adjustment(shop, "stock_out", Line(product, 4)));

        await shop.Owner.PostAsJsonAsync(U($"/api/v1/inventory/adjustments/{received.GetProperty("id").GetGuid()}/cancel"), new { reason = "Mistake" }, Ct)
            .ShouldFailAsync(HttpStatusCode.Conflict, "insufficient_stock");
        (await StockAsync(shop.Owner, product)).GetProperty("onHand").GetDecimal().ShouldBe(1m);
    }

    [Fact]
    public async Task The_same_request_id_posts_once()
    {
        using var shop = await ShopAsync();
        var product = await ProductAsync(shop, "Retry Rice");
        var body = Adjustment(shop, "opening", Line(product, 7, 50m));

        var first = await PostAsync(shop.Owner, body);
        var again = await PostAsync(shop.Owner, body, HttpStatusCode.OK);
        again.GetProperty("id").GetGuid().ShouldBe(first.GetProperty("id").GetGuid());
        first.GetProperty("adjustmentNo").GetString()!.ShouldStartWith("ADJ/");
        (await StockAsync(shop.Owner, product)).GetProperty("onHand").GetDecimal().ShouldBe(7m);
    }

    [Fact]
    public async Task Physical_count_posts_the_variance_and_lists_movements_during_the_count()
    {
        using var shop = await ShopAsync();
        var counted = await ProductAsync(shop, "Count Jar");
        var busy = await ProductAsync(shop, "Count Busy");
        var untouched = await ProductAsync(shop, "Count Untouched");
        await PostAsync(shop.Owner, Adjustment(shop, "opening", Line(counted, 10, 4m), Line(busy, 20, 4m), Line(untouched, 3, 4m)));

        var count = await ReadAsync(await shop.Owner.PostAsJsonAsync(U("/api/v1/inventory/counts"),
            new { warehouseId = shop.WarehouseId, reason = "Year end", requestId = Guid.NewGuid() }, Ct), HttpStatusCode.Created);
        var id = count.GetProperty("id").GetGuid();
        count.GetProperty("status").GetString().ShouldBe("draft");
        count.GetProperty("lineCount").GetInt32().ShouldBe(3);

        // Someone sells from the shelf while the count is open.
        await PostAsync(shop.Owner, Adjustment(shop, "stock_out", Line(busy, 2)));

        var progress = await ReadAsync(await shop.Owner.PutAsJsonAsync(U($"/api/v1/inventory/counts/{id}/lines"),
            new { entries = new[] { new { productId = counted, batchId = (Guid?)null, countedQty = 8m }, new { productId = busy, batchId = (Guid?)null, countedQty = 18m } } }, Ct));
        progress.GetProperty("counted").GetInt32().ShouldBe(2);
        progress.GetProperty("withVariance").GetInt32().ShouldBe(2);

        var variance = await ReadAsync(await shop.Owner.GetAsync(U($"/api/v1/inventory/counts/{id}/lines?filter=variance"), Ct));
        variance.GetProperty("lines").GetProperty("totalCount").GetInt64().ShouldBe(2);

        var posted = await ReadAsync(await shop.Owner.PostAsync(U($"/api/v1/inventory/counts/{id}/post"), null, Ct));
        posted.GetProperty("adjustment").GetProperty("status").GetString().ShouldBe("posted");
        posted.GetProperty("movedDuringCount").EnumerateArray().Single().GetProperty("productId").GetGuid().ShouldBe(busy);

        (await StockAsync(shop.Owner, counted)).GetProperty("onHand").GetDecimal().ShouldBe(8m);
        // Variance is against the book quantity at the start (20): 18 âˆ’ 20 = âˆ’2 on top of the sale.
        (await StockAsync(shop.Owner, busy)).GetProperty("onHand").GetDecimal().ShouldBe(16m);
        (await StockAsync(shop.Owner, untouched)).GetProperty("onHand").GetDecimal().ShouldBe(3m);

        await shop.Owner.PostAsync(U($"/api/v1/inventory/counts/{id}/post"), null, Ct).ShouldFailAsync(HttpStatusCode.Conflict, "invalid_status_transition");
        (await ReconcileAsync(shop.Owner)).GetProperty("mismatches").GetArrayLength().ShouldBe(0);
    }

    [Fact]
    public async Task Batches_need_expiry_and_are_listed_first_expiry_first()
    {
        using var shop = await ShopAsync();
        var product = await ProductAsync(shop, "Syrup", tracking: "batch", trackExpiry: true);
        var today = DateOnly.FromDateTime(DateTime.UtcNow);

        await shop.Owner.PostAsJsonAsync(U("/api/v1/inventory/adjustments"), Adjustment(shop, "opening", Line(product, 5, 10m, batchNo: "B1")), Ct)
            .ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");
        await PostAsync(shop.Owner, Adjustment(shop, "opening",
            Line(product, 5, 10m, batchNo: "late", expiryDate: today.AddDays(200)),
            Line(product, 3, 10m, batchNo: "soon", expiryDate: today.AddDays(10))));

        var batches = await ReadAsync(await shop.Owner.GetAsync(U($"/api/v1/inventory/products/{product}/batches"), Ct));
        batches.EnumerateArray().Select(b => b.GetProperty("batchNo").GetString()).ShouldBe(["SOON", "LATE"]);
        var soon = batches[0].GetProperty("id").GetGuid();

        var expiring = await ReadAsync(await shop.Owner.GetAsync(U("/api/v1/inventory/expiring?days=30"), Ct));
        expiring.EnumerateArray().Single().GetProperty("batchNo").GetString().ShouldBe("SOON");

        // A batch-tracked issue must say which batch.
        await shop.Owner.PostAsJsonAsync(U("/api/v1/inventory/adjustments"), Adjustment(shop, "expiry", Line(product, 1)), Ct)
            .ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");
        await PostAsync(shop.Owner, Adjustment(shop, "expiry", Line(product, 3, batchId: soon)));
        (await StockAsync(shop.Owner, product)).GetProperty("onHand").GetDecimal().ShouldBe(5m);
        (await ReadAsync(await shop.Owner.GetAsync(U($"/api/v1/inventory/products/{product}/batches?inStock=true"), Ct))).GetArrayLength().ShouldBe(1);
        (await ReconcileAsync(shop.Owner)).GetProperty("mismatches").GetArrayLength().ShouldBe(0);
    }

    [Fact]
    public async Task Ledger_rows_cannot_be_changed_even_by_the_owner_role()
    {
        using var shop = await ShopAsync();
        var product = await ProductAsync(shop, "Immutable Salt");
        await PostAsync(shop.Owner, Adjustment(shop, "opening", Line(product, 4, 9m)));

        await using var connection = new NpgsqlConnection(api.OwnerConnectionString);
        await connection.OpenAsync(Ct);
        await using var update = new NpgsqlCommand("UPDATE inventory.stock_transactions SET quantity = 400 WHERE tenant_id = @t", connection);
        update.Parameters.AddWithValue("t", shop.Tenant.Id);
        await Should.ThrowAsync<PostgresException>(() => update.ExecuteNonQueryAsync(Ct));
        await using var delete = new NpgsqlCommand("DELETE FROM inventory.stock_transactions WHERE tenant_id = @t", connection);
        delete.Parameters.AddWithValue("t", shop.Tenant.Id);
        await Should.ThrowAsync<PostgresException>(() => delete.ExecuteNonQueryAsync(Ct));
    }

    [Fact]
    public async Task One_business_never_sees_or_moves_another_businesses_stock()
    {
        using var a = await ShopAsync();
        using var b = await ShopAsync();
        var product = await ProductAsync(a, "Private Ghee");
        var opening = await PostAsync(a.Owner, Adjustment(a, "opening", Line(product, 9, 300m)));
        var id = opening.GetProperty("id").GetGuid();

        await b.Owner.GetAsync(U($"/api/v1/inventory/adjustments/{id}"), Ct).ShouldFailAsync(HttpStatusCode.NotFound, "not_found");
        await b.Owner.PostAsJsonAsync(U($"/api/v1/inventory/adjustments/{id}/cancel"), new { reason = "Mine" }, Ct).ShouldFailAsync(HttpStatusCode.NotFound, "not_found");
        await b.Owner.GetAsync(U($"/api/v1/inventory/products/{product}/stock"), Ct).ShouldFailAsync(HttpStatusCode.NotFound, "not_found");
        // B's warehouse with A's product, and A's warehouse from B, are both refused.
        await b.Owner.PostAsJsonAsync(U("/api/v1/inventory/adjustments"), Adjustment(b, "stock_in", Line(product, 1, 1m)), Ct)
            .ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");
        await b.Owner.GetAsync(U($"/api/v1/inventory/stock?warehouseId={a.WarehouseId}"), Ct).ShouldFailAsync(HttpStatusCode.NotFound, "not_found");
        (await ReadAsync(await b.Owner.GetAsync(U("/api/v1/inventory/movements"), Ct))).GetProperty("totalCount").GetInt64().ShouldBe(0);
        (await StockAsync(a.Owner, product)).GetProperty("onHand").GetDecimal().ShouldBe(9m);
    }

    [Fact]
    public async Task Permissions_and_the_feature_switch_are_enforced_on_the_server()
    {
        using var shop = await ShopAsync();
        var product = await ProductAsync(shop, "Guarded Dal");
        await PostAsync(shop.Owner, Adjustment(shop, "opening", Line(product, 6, 70m)));

        var (_, staffToken) = await CreateUserAsync(api, shop.Tenant, [shop.BranchId], "STAFF");
        using var staff = api.ClientWith(staffToken);
        var seen = await StockAsync(staff, product);
        seen.GetProperty("onHand").GetDecimal().ShouldBe(6m);
        seen.GetProperty("stockValue").ValueKind.ShouldBe(JsonValueKind.Null);
        seen.GetProperty("positions")[0].GetProperty("averageCost").ValueKind.ShouldBe(JsonValueKind.Null);
        await staff.PostAsJsonAsync(U("/api/v1/inventory/adjustments"), Adjustment(shop, "stock_in", Line(product, 1, 1m)), Ct)
            .ShouldFailAsync(HttpStatusCode.Forbidden, "permission_denied");
        await staff.GetAsync(U("/api/v1/inventory/movements"), Ct).ShouldFailAsync(HttpStatusCode.Forbidden, "permission_denied");
        await staff.PutAsJsonAsync(U("/api/v1/inventory/settings"), new { allowNegativeStock = true }, Ct).ShouldFailAsync(HttpStatusCode.Forbidden, "permission_denied");

        // A staff user of no branch still sees all the stock, because every role has inventory.all_branches by default ...
        var (unassignedId, unassignedToken) = await CreateUserAsync(api, shop.Tenant, "STAFF");
        using var unassigned = api.ClientWith(unassignedToken);
        (await StockAsync(unassigned, product)).GetProperty("onHand").GetDecimal().ShouldBe(6m);

        // ... and with it taken away sees no warehouse at all.
        await DenyAsync(api, shop.Tenant, unassignedId, "inventory.all_branches");
        (await StockAsync(unassigned, product)).GetProperty("onHand").GetDecimal().ShouldBe(0m);
        await unassigned.GetAsync(U($"/api/v1/inventory/stock?warehouseId={shop.WarehouseId}"), Ct).ShouldFailAsync(HttpStatusCode.NotFound, "not_found");

        var (_, keeperToken) = await CreateUserAsync(api, shop.Tenant, [shop.BranchId], "INVENTORY_MANAGER");
        using var keeper = api.ClientWith(keeperToken);
        await PostAsync(keeper, Adjustment(shop, "damage", Line(product, 1)));

        // Switching Inventory off closes every inventory endpoint; switching it back on shows the same stock (nothing deleted).
        await SetFeatureAsync(api, shop.Tenant.Id, "INVENTORY", enable: false, cascade: true);
        await shop.Owner.GetAsync(U("/api/v1/inventory/stock"), Ct).ShouldFailAsync(HttpStatusCode.Forbidden, "feature_disabled");
        await SetFeatureAsync(api, shop.Tenant.Id, "INVENTORY", enable: true);
        (await StockAsync(shop.Owner, product)).GetProperty("onHand").GetDecimal().ShouldBe(5m);
    }

    [Fact]
    public async Task A_product_with_stock_keeps_its_base_unit_and_tracking_mode()
    {
        using var shop = await ShopAsync();
        var product = await ProductAsync(shop, "Fixed Unit Sugar");
        await PostAsync(shop.Owner, Adjustment(shop, "opening", Line(product, 2, 40m)));
        var current = await ReadAsync(await shop.Owner.GetAsync(U($"/api/v1/products/{product}"), Ct));
        var version = current.GetProperty("version").GetUInt32();

        var unitChange = await ReadAsync(await shop.Owner.PutAsJsonAsync(U($"/api/v1/products/{product}"),
            new { name = "Fixed Unit Sugar", baseUnitId = shop.Units["KG"], sellingPrice = 150m, gstRate = 5m, trackingMode = "none", version }, Ct), HttpStatusCode.BadRequest);
        unitChange.GetProperty("fields").TryGetProperty("baseUnitId", out _).ShouldBeTrue();

        var trackingChange = await ReadAsync(await shop.Owner.PutAsJsonAsync(U($"/api/v1/products/{product}"),
            new { name = "Fixed Unit Sugar", baseUnitId = shop.Units["PCS"], sellingPrice = 150m, gstRate = 5m, trackingMode = "batch", version }, Ct), HttpStatusCode.BadRequest);
        trackingChange.GetProperty("fields").TryGetProperty("trackingMode", out _).ShouldBeTrue();
    }

    [Fact]
    public async Task Opening_stock_cannot_be_dated_in_the_future_and_needs_lines()
    {
        using var shop = await ShopAsync();
        var product = await ProductAsync(shop, "Future Jam");
        var tomorrow = DateOnly.FromDateTime(DateTime.UtcNow).AddDays(2);

        var problem = await ReadAsync(await shop.Owner.PostAsJsonAsync(U("/api/v1/inventory/adjustments"),
            new { type = "opening", warehouseId = shop.WarehouseId, date = tomorrow, lines = new[] { Line(product, 1, 1m) } }, Ct), HttpStatusCode.BadRequest);
        problem.GetProperty("fields").TryGetProperty("date", out _).ShouldBeTrue();
        await shop.Owner.PostAsJsonAsync(U("/api/v1/inventory/adjustments"), new { type = "opening", warehouseId = shop.WarehouseId, lines = Array.Empty<object>() }, Ct)
            .ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");
        await shop.Owner.PostAsJsonAsync(U("/api/v1/inventory/adjustments"), Adjustment(shop, "physical_count", Line(product, 1)), Ct)
            .ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");
    }
}
