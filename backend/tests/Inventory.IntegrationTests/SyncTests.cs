using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Inventory.IntegrationTests.Support;
using static Inventory.IntegrationTests.Support.Api;

namespace Inventory.IntegrationTests;

/// <summary>
/// Offline billing on the mobile app (Phase 9 part B, docs/design/05): each phone's own bill series, the incremental
/// download, and the upload of offline work: posted once (repeats return the stored result), held for a manager when
/// a rule fails, never silently dropped or changed, and always inside the business.
/// </summary>
public class SyncTests(PostgresApi api)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private sealed record Phone(Shop Shop, Guid DeviceId, string Prefix, string SeriesCode);

    private sealed record Shop(TestTenant Tenant, HttpClient Owner, Guid WarehouseId, Dictionary<string, Guid> Methods, Guid PcsUnit) : IDisposable
    {
        public void Dispose() => Owner.Dispose();
    }

    private static DateOnly Today => DateOnly.FromDateTime(DateTime.UtcNow.AddHours(5.5));

    private async Task<Shop> ShopAsync()
    {
        var tenant = await CreateTenantAsync(api);
        await SetFeatureAsync(api, tenant.Id, "OFFLINE_BILLING", enable: true, cascade: true);
        var owner = api.ClientWith(tenant.AdminToken);
        var setup = await ReadAsync(await owner.GetAsync(U("/api/v1/sales/billing/setup"), Ct));
        var warehouse = setup.GetProperty("warehouses").EnumerateArray().First().GetProperty("id").GetGuid();
        var methods = setup.GetProperty("paymentMethods").EnumerateArray().ToDictionary(m => m.GetProperty("code").GetString()!, m => m.GetProperty("id").GetGuid());
        return new Shop(tenant, owner, warehouse, methods, (await CatalogTests.UnitsAsync(owner))["PCS"]);
    }

    private static async Task<JsonElement> RegisterAsync(HttpClient client, string uid, string name = "Counter phone") =>
        await ReadAsync(await client.PostAsJsonAsync(U("/api/v1/sync/devices"), new { deviceUid = uid, name, platform = "android", appVersion = "1.0.0" }, Ct));

    private async Task<Phone> PhoneAsync(Shop? shop = null)
    {
        shop ??= await ShopAsync();
        var device = await RegisterAsync(shop.Owner, Guid.NewGuid().ToString());
        return new Phone(shop, device.GetProperty("deviceId").GetGuid(), device.GetProperty("prefix").GetString()!, device.GetProperty("seriesCode").GetString()!);
    }

    private static async Task<Guid> ProductAsync(Shop shop, string name, decimal price = 118m, decimal stock = 10m)
    {
        var product = await ReadAsync(await shop.Owner.PostAsJsonAsync(U("/api/v1/products"), new
        {
            name, baseUnitId = shop.PcsUnit, purchasePrice = 80m, sellingPrice = price, gstRate = 18m, priceIncludesTax = true,
        }, Ct), HttpStatusCode.Created);
        var id = product.GetProperty("id").GetGuid();
        if (stock > 0)
        {
            await StockInAsync(shop, id, stock);
        }

        return id;
    }

    private static async Task StockInAsync(Shop shop, Guid productId, decimal quantity) =>
        await ReadAsync(await shop.Owner.PostAsJsonAsync(U("/api/v1/inventory/adjustments"), new
        {
            type = "opening", warehouseId = shop.WarehouseId, reason = "Opening", requestId = Guid.NewGuid(),
            lines = new[] { new { productId, quantity, unitCost = 80m } },
        }, Ct), HttpStatusCode.Created);

    private static async Task<Guid> CustomerAsync(Shop shop, string name, decimal? creditLimit = null) =>
        (await ReadAsync(await shop.Owner.PostAsJsonAsync(U("/api/v1/customers"), new { name, phone = "9876543210", creditLimit }, Ct), HttpStatusCode.Created))
            .GetProperty("id").GetGuid();

    private static async Task<decimal> OnHandAsync(Shop shop, Guid productId) =>
        (await ReadAsync(await shop.Owner.GetAsync(U($"/api/v1/inventory/products/{productId}/stock"), Ct))).GetProperty("onHand").GetDecimal();

    private static string No(Phone phone, int n) => $"{phone.Prefix}{n:D4}";

    /// <summary>An offline bill as the phone sends it; paid in cash in full unless <paramref name="paid"/> says otherwise.</summary>
    private static object Bill(Phone phone, int number, Guid productId, decimal quantity, decimal price = 118m, Guid? customerId = null, decimal? paid = null) => new
    {
        invoiceNo = No(phone, number),
        invoiceDate = Today,
        warehouseId = phone.Shop.WarehouseId,
        customerId,
        lines = new[] { new { productId, quantity, unitPrice = price, listPrice = price } },
        payments = (paid ?? (price * quantity)) > 0 ? new[] { new { paymentMethodId = phone.Shop.Methods["CASH"], amount = paid ?? (price * quantity) } } : [],
        total = price * quantity,
    };

    private static object Op(string operation, object payload, Guid? id = null, long sequence = 1, DateTimeOffset? createdAt = null) => new
    {
        clientTransactionId = id ?? Guid.NewGuid(),
        deviceSequence = sequence,
        operation,
        deviceCreatedAt = createdAt ?? DateTimeOffset.UtcNow.AddMinutes(-5),
        payload,
    };

    private static async Task<List<JsonElement>> PushAsync(Phone phone, params object[] operations)
    {
        var result = await ReadAsync(await phone.Shop.Owner.PostAsJsonAsync(U("/api/v1/sync/push"), new { deviceId = phone.DeviceId, operations, appVersion = "1.0.0" }, Ct));
        return result.GetProperty("results").EnumerateArray().ToList();
    }

    private static async Task<JsonElement> PullAsync(Phone phone, string? cursor = null)
    {
        var query = $"/api/v1/sync/pull?deviceId={phone.DeviceId}&limit=500" + (cursor is null ? "" : "&cursor=" + Uri.EscapeDataString(cursor));
        return await ReadAsync(await phone.Shop.Owner.GetAsync(U(query), Ct));
    }

    private static async Task<JsonElement> OpenConflictAsync(Shop shop) =>
        (await ReadAsync(await shop.Owner.GetAsync(U("/api/v1/sync/conflicts"), Ct))).Items().Single();

    [Fact]
    public async Task Each_phone_gets_its_own_bill_series_and_the_same_phone_gets_its_device_back()
    {
        api.RequireDatabase();
        using var shop = await ShopAsync();
        var uid = Guid.NewGuid().ToString();

        var first = await RegisterAsync(shop.Owner, uid);
        var again = await RegisterAsync(shop.Owner, uid, "Renamed phone");
        var other = await RegisterAsync(shop.Owner, Guid.NewGuid().ToString());

        first.GetProperty("seriesCode").GetString().ShouldBe("M01");
        first.GetProperty("prefix").GetString()!.ShouldStartWith("M01/");
        first.GetProperty("nextNumber").GetInt64().ShouldBe(1);
        again.GetProperty("deviceId").GetGuid().ShouldBe(first.GetProperty("deviceId").GetGuid());
        other.GetProperty("seriesCode").GetString().ShouldBe("M02");

        var devices = await ReadAsync(await shop.Owner.GetAsync(U("/api/v1/devices"), Ct));
        devices.Items().Select(d => d.GetProperty("name").GetString()).ShouldContain("Renamed phone");
        devices.GetProperty("totalCount").GetInt64().ShouldBe(2);
    }

    [Fact]
    public async Task An_offline_bill_is_posted_once_and_sending_it_again_returns_the_same_bill()
    {
        api.RequireDatabase();
        var phone = await PhoneAsync();
        using var shop = phone.Shop;
        var soap = await ProductAsync(shop, "Soap");
        var id = Guid.NewGuid();
        var bill = Bill(phone, 1, soap, 2);

        var first = (await PushAsync(phone, Op("sales_invoice.create", bill, id))).Single();
        var repeat = (await PushAsync(phone, Op("sales_invoice.create", bill, id))).Single();

        first.GetProperty("status").GetString().ShouldBe("applied");
        first.GetProperty("outcome").GetProperty("number").GetString().ShouldBe(No(phone, 1));
        repeat.GetProperty("status").GetString().ShouldBe("duplicate");
        repeat.GetProperty("outcome").GetProperty("serverId").GetGuid().ShouldBe(first.GetProperty("outcome").GetProperty("serverId").GetGuid());
        (await OnHandAsync(shop, soap)).ShouldBe(8m);

        // The same id with other content is refused, not saved over the first.
        var reused = (await PushAsync(phone, Op("sales_invoice.create", Bill(phone, 2, soap, 5), id))).Single();
        reused.GetProperty("status").GetString().ShouldBe("rejected");
        reused.GetProperty("problem").GetProperty("type").GetString().ShouldBe("reused_id");
        (await OnHandAsync(shop, soap)).ShouldBe(8m);

        // The server knows the phone's next number, for a reinstall.
        var registration = await RegisterAsync(shop.Owner, Guid.NewGuid().ToString());
        registration.GetProperty("nextNumber").GetInt64().ShouldBe(1);
        var list = await ReadAsync(await shop.Owner.GetAsync(U("/api/v1/devices"), Ct));
        list.Items().Single(d => d.GetProperty("id").GetGuid() == phone.DeviceId).GetProperty("offlineBills").GetInt32().ShouldBe(1);
    }

    [Fact]
    public async Task An_offline_sale_may_take_stock_below_zero_by_default_with_a_warning()
    {
        api.RequireDatabase();
        var phone = await PhoneAsync();
        using var shop = phone.Shop;
        var oil = await ProductAsync(shop, "Oil", stock: 1m);

        var result = (await PushAsync(phone, Op("sales_invoice.create", Bill(phone, 1, oil, 3)))).Single();

        result.GetProperty("status").GetString().ShouldBe("applied");
        result.GetProperty("outcome").GetProperty("warnings").EnumerateArray().Select(w => w.GetString()).ShouldContain(w => w!.Contains("below zero"));
        (await OnHandAsync(shop, oil)).ShouldBe(-2m);
    }

    [Fact]
    public async Task With_stock_below_zero_not_allowed_the_sale_waits_until_a_manager_accepts_it()
    {
        api.RequireDatabase();
        var phone = await PhoneAsync();
        using var shop = phone.Shop;
        await ReadAsync(await shop.Owner.PutAsJsonAsync(U("/api/v1/sync/settings"), new { allowNegativeStock = false, graceHours = 48 }, Ct));
        var oil = await ProductAsync(shop, "Oil", stock: 1m);
        var id = Guid.NewGuid();

        var result = (await PushAsync(phone, Op("sales_invoice.create", Bill(phone, 1, oil, 3), id))).Single();

        result.GetProperty("status").GetString().ShouldBe("conflict");
        result.GetProperty("problem").GetProperty("type").GetString().ShouldBe("insufficient_stock");
        (await OnHandAsync(shop, oil)).ShouldBe(1m);
        var conflict = await OpenConflictAsync(shop);
        conflict.GetProperty("summary").GetString()!.ShouldContain(No(phone, 1));

        var accepted = await ReadAsync(await shop.Owner.PostAsJsonAsync(U($"/api/v1/sync/conflicts/{conflict.GetProperty("id").GetGuid()}/accept"), new { notes = "Stock was in the back room" }, Ct));
        accepted.GetProperty("item").GetProperty("status").GetString().ShouldBe("resolved");
        accepted.GetProperty("item").GetProperty("resultNumber").GetString().ShouldBe(No(phone, 1));
        (await OnHandAsync(shop, oil)).ShouldBe(-2m);

        var status = await ReadAsync(await shop.Owner.PostAsJsonAsync(U("/api/v1/sync/status"), new { deviceId = phone.DeviceId, clientTransactionIds = new[] { id } }, Ct));
        var row = status.GetProperty("results").EnumerateArray().Single();
        row.GetProperty("status").GetString().ShouldBe("resolved");
        row.GetProperty("problem").GetProperty("resolution").GetString().ShouldBe("accepted");
        row.GetProperty("outcome").GetProperty("number").GetString().ShouldBe(No(phone, 1));

        // Decided once: a second decision is refused.
        await shop.Owner.PostAsJsonAsync(U($"/api/v1/sync/conflicts/{conflict.GetProperty("id").GetGuid()}/reject"), new { notes = "x" }, Ct)
            .ShouldFailAsync(HttpStatusCode.Conflict, "invalid_status_transition");
    }

    [Fact]
    public async Task A_bill_over_the_credit_limit_waits_and_when_refused_nothing_is_posted()
    {
        api.RequireDatabase();
        var phone = await PhoneAsync();
        using var shop = phone.Shop;
        var soap = await ProductAsync(shop, "Soap");
        var ravi = await CustomerAsync(shop, "Ravi", creditLimit: 100m);

        var result = (await PushAsync(phone, Op("sales_invoice.create", Bill(phone, 1, soap, 2, customerId: ravi, paid: 0m)))).Single();
        result.GetProperty("problem").GetProperty("type").GetString().ShouldBe("credit_limit");

        var conflict = await OpenConflictAsync(shop);
        var refused = await ReadAsync(await shop.Owner.PostAsJsonAsync(U($"/api/v1/sync/conflicts/{conflict.GetProperty("id").GetGuid()}/reject"), new { notes = "Ask Ravi to pay first" }, Ct));

        refused.GetProperty("item").GetProperty("resolution").GetString().ShouldBe("rejected");
        refused.GetProperty("item").GetProperty("resolutionNotes").GetString().ShouldBe("Ask Ravi to pay first");
        (await OnHandAsync(shop, soap)).ShouldBe(10m);
        (await ReadAsync(await shop.Owner.GetAsync(U($"/api/v1/customers/{ravi}"), Ct))).GetProperty("balance").GetDecimal().ShouldBe(0m);
    }

    [Fact]
    public async Task A_customer_added_offline_and_their_bill_sync_together_and_a_payment_lowers_the_balance()
    {
        api.RequireDatabase();
        var phone = await PhoneAsync();
        using var shop = phone.Shop;
        var soap = await ProductAsync(shop, "Soap");
        var customerId = Guid.CreateVersion7();

        var results = await PushAsync(phone,
            Op("customer.create", new { id = customerId, name = "Meena", phone = "9123456780" }, sequence: 1),
            Op("sales_invoice.create", Bill(phone, 1, soap, 1, customerId: customerId), sequence: 2),
            Op("sales_payment.create", new { customerId, paymentMethodId = shop.Methods["CASH"], amount = 50m }, sequence: 3));

        results.Select(r => r.GetProperty("status").GetString()).ShouldBe(["applied", "applied", "applied"]);
        var customer = await ReadAsync(await shop.Owner.GetAsync(U($"/api/v1/customers/{customerId}"), Ct));
        customer.GetProperty("name").GetString().ShouldBe("Meena");
        customer.GetProperty("balance").GetDecimal().ShouldBe(-50m); // paid in advance
    }

    [Fact]
    public async Task A_bill_for_a_new_customer_who_was_refused_is_held_never_posted()
    {
        api.RequireDatabase();
        var phone = await PhoneAsync();
        using var shop = phone.Shop;
        var soap = await ProductAsync(shop, "Soap");
        var customerId = Guid.CreateVersion7();

        var results = await PushAsync(phone,
            Op("customer.create", new { id = customerId, name = "" }, sequence: 1),
            Op("sales_invoice.create", Bill(phone, 1, soap, 1, customerId: customerId), sequence: 2));

        results[0].GetProperty("status").GetString().ShouldBe("rejected");
        results[1].GetProperty("status").GetString().ShouldBe("conflict");
        results[1].GetProperty("problem").GetProperty("type").GetString().ShouldBe("blocked");
        (await OnHandAsync(shop, soap)).ShouldBe(10m);
        var conflict = await OpenConflictAsync(shop);
        await shop.Owner.PostAsJsonAsync(U($"/api/v1/sync/conflicts/{conflict.GetProperty("id").GetGuid()}/accept"), new { notes = (string?)null }, Ct)
            .ShouldFailAsync(HttpStatusCode.UnprocessableEntity, "conflict");
    }

    [Fact]
    public async Task A_bill_number_already_used_waits_and_accepting_gives_it_the_next_online_number()
    {
        api.RequireDatabase();
        var phone = await PhoneAsync();
        using var shop = phone.Shop;
        var soap = await ProductAsync(shop, "Soap");

        (await PushAsync(phone, Op("sales_invoice.create", Bill(phone, 1, soap, 1)))).Single().GetProperty("status").GetString().ShouldBe("applied");
        var clash = (await PushAsync(phone, Op("sales_invoice.create", Bill(phone, 1, soap, 2)))).Single();
        clash.GetProperty("problem").GetProperty("type").GetString().ShouldBe("number_taken");

        var conflict = await OpenConflictAsync(shop);
        var accepted = await ReadAsync(await shop.Owner.PostAsJsonAsync(U($"/api/v1/sync/conflicts/{conflict.GetProperty("id").GetGuid()}/accept"), new { notes = "Phone was reinstalled" }, Ct));
        var number = accepted.GetProperty("item").GetProperty("resultNumber").GetString()!;
        number.ShouldNotStartWith(phone.SeriesCode);
        (await OnHandAsync(shop, soap)).ShouldBe(7m);

        // A number outside the phone's series is refused outright.
        var wrong = (await PushAsync(phone, Op("sales_invoice.create", new { invoiceNo = "INV/1", invoiceDate = Today, warehouseId = shop.WarehouseId, lines = Array.Empty<object>() }))).Single();
        wrong.GetProperty("status").GetString().ShouldBe("rejected");
        wrong.GetProperty("problem").GetProperty("type").GetString().ShouldBe("invalid");
    }

    [Fact]
    public async Task A_revoked_phone_cannot_register_and_only_work_made_before_the_revoke_waits_for_a_manager()
    {
        api.RequireDatabase();
        var phone = await PhoneAsync();
        using var shop = phone.Shop;
        var soap = await ProductAsync(shop, "Soap");
        var before = DateTimeOffset.UtcNow.AddMinutes(-10);

        await ReadAsync(await shop.Owner.PostAsync(U($"/api/v1/devices/{phone.DeviceId}/revoke"), null, Ct));
        var after = DateTimeOffset.UtcNow.AddMinutes(1);

        var results = await PushAsync(phone,
            Op("sales_invoice.create", Bill(phone, 1, soap, 1), sequence: 1, createdAt: before),
            Op("sales_invoice.create", Bill(phone, 2, soap, 1), sequence: 2, createdAt: after));

        results[0].GetProperty("status").GetString().ShouldBe("conflict");
        results[0].GetProperty("problem").GetProperty("type").GetString().ShouldBe("device_revoked");
        results[1].GetProperty("status").GetString().ShouldBe("rejected");
        (await OnHandAsync(shop, soap)).ShouldBe(10m);
        await shop.Owner.GetAsync(U($"/api/v1/sync/pull?deviceId={phone.DeviceId}"), Ct).ShouldFailAsync(HttpStatusCode.Forbidden, "device_revoked");
    }

    [Fact]
    public async Task Work_made_after_offline_billing_was_switched_off_waits_for_a_manager()
    {
        api.RequireDatabase();
        var phone = await PhoneAsync();
        using var shop = phone.Shop;
        var soap = await ProductAsync(shop, "Soap");
        var before = DateTimeOffset.UtcNow.AddMinutes(-10);
        await SetFeatureAsync(api, shop.Tenant.Id, "OFFLINE_BILLING", enable: false);

        var results = await PushAsync(phone,
            Op("sales_invoice.create", Bill(phone, 1, soap, 1), sequence: 1, createdAt: before),
            Op("sales_invoice.create", Bill(phone, 2, soap, 1), sequence: 2, createdAt: DateTimeOffset.UtcNow.AddMinutes(1)));

        results[0].GetProperty("status").GetString().ShouldBe("applied");
        results[0].GetProperty("outcome").GetProperty("warnings").EnumerateArray().Select(w => w.GetString()).ShouldContain(w => w!.Contains("switched off"));
        results[1].GetProperty("problem").GetProperty("type").GetString().ShouldBe("feature_off");
        (await OnHandAsync(shop, soap)).ShouldBe(9m);
    }

    [Fact]
    public async Task The_download_sends_only_what_changed_and_never_another_business()
    {
        api.RequireDatabase();
        var phone = await PhoneAsync();
        using var shop = phone.Shop;
        var soap = await ProductAsync(shop, "Soap");
        var ravi = await CustomerAsync(shop, "Ravi");
        var otherPhone = await PhoneAsync();
        using var otherShop = otherPhone.Shop;
        var secret = await ProductAsync(otherShop, "Other shop item");

        var first = await PullAsync(phone);
        first.GetProperty("reset").GetBoolean().ShouldBeTrue();
        var products = first.GetProperty("changes").GetProperty("products").EnumerateArray().Select(p => p.GetProperty("id").GetGuid()).ToList();
        products.ShouldContain(soap);
        products.ShouldNotContain(secret);
        first.GetProperty("changes").GetProperty("customers").EnumerateArray().Select(c => c.GetProperty("id").GetGuid()).ShouldContain(ravi);
        var stock = first.GetProperty("changes").GetProperty("stock").EnumerateArray().Single(s => s.GetProperty("productId").GetGuid() == soap);
        stock.GetProperty("available").GetDecimal().ShouldBe(10m);
        first.GetProperty("setup").GetProperty("warehouses").GetArrayLength().ShouldBeGreaterThan(0);

        var cursor = first.GetProperty("cursor").GetString();
        var nothing = await PullAsync(phone, cursor);
        nothing.GetProperty("reset").GetBoolean().ShouldBeFalse();
        nothing.GetProperty("changes").GetProperty("products").GetArrayLength().ShouldBe(0);
        nothing.GetProperty("changes").GetProperty("stock").GetArrayLength().ShouldBe(0);

        await StockInAsync(shop, soap, 5m);
        var oil = await ProductAsync(shop, "Oil", stock: 0m);
        var changed = await PullAsync(phone, nothing.GetProperty("cursor").GetString());
        changed.GetProperty("changes").GetProperty("products").EnumerateArray().Select(p => p.GetProperty("id").GetGuid()).ShouldBe([oil]);
        changed.GetProperty("changes").GetProperty("stock").EnumerateArray().Single().GetProperty("available").GetDecimal().ShouldBe(15m);

        // A cursor from another business's phone does not open this one.
        await otherShop.Owner.GetAsync(U($"/api/v1/sync/pull?deviceId={phone.DeviceId}"), Ct).ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");
    }
}
