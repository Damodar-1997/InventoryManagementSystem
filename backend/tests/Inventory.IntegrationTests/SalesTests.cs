using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Inventory.Domain.Tax;
using Inventory.IntegrationTests.Support;
using Npgsql;
using static Inventory.IntegrationTests.Support.Api;

namespace Inventory.IntegrationTests;

/// <summary>
/// Phase 5 part A (billing): stock out on sale (#4), cancellation reversal (#6), partial payments and balances (#11),
/// rollback when billing fails (#12), GST, credit rules, price controls, idempotency, isolation and immutability.
/// </summary>
public class SalesTests(PostgresApi api)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private sealed record Shop(TestTenant Tenant, HttpClient Owner, Guid WarehouseId, Guid BranchId, Dictionary<string, Guid> Units, Dictionary<string, Guid> Methods) : IDisposable
    {
        public void Dispose() => Owner.Dispose();
    }

    /// <summary>A business; with <paramref name="gst"/>, registered for regular GST in Maharashtra (27).</summary>
    private async Task<Shop> ShopAsync(bool gst = true)
    {
        var tenant = await CreateTenantAsync(api);
        var owner = api.ClientWith(tenant.AdminToken);
        if (gst)
        {
            await ReadAsync(await owner.PutAsJsonAsync(U("/api/v1/settings/gst"), new { gstScheme = "regular", gstin = GstinFor("27"), pan = "AAPFU0939F", stateCode = "27" }, Ct));
        }

        var setup = await ReadAsync(await owner.GetAsync(U("/api/v1/sales/billing/setup"), Ct));
        var warehouse = setup.GetProperty("warehouses").EnumerateArray().First();
        var methods = setup.GetProperty("paymentMethods").EnumerateArray().ToDictionary(m => m.GetProperty("code").GetString()!, m => m.GetProperty("id").GetGuid());
        return new Shop(tenant, owner, warehouse.GetProperty("id").GetGuid(), warehouse.GetProperty("branchId").GetGuid(), await CatalogTests.UnitsAsync(owner), methods);
    }

    private static string GstinFor(string state)
    {
        var first14 = state + "AAPFU0939F1Z";
        return first14 + Gstin.CheckCharacter(first14);
    }

    /// <summary>A product priced including GST, with opening stock at the given cost.</summary>
    private static async Task<Guid> ProductAsync(Shop shop, string name, decimal price = 118m, decimal gst = 18m, decimal stock = 10m, decimal cost = 80m, decimal? minPrice = null, decimal? mrp = null)
    {
        var product = await ReadAsync(await shop.Owner.PostAsJsonAsync(U("/api/v1/products"), new
        {
            name,
            baseUnitId = shop.Units["PCS"],
            purchasePrice = cost,
            sellingPrice = price,
            minSellingPrice = minPrice,
            mrp,
            gstRate = gst,
            priceIncludesTax = true,
        }, Ct), HttpStatusCode.Created);
        var id = product.GetProperty("id").GetGuid();
        if (stock > 0)
        {
            await ReadAsync(await shop.Owner.PostAsJsonAsync(U("/api/v1/inventory/adjustments"), new
            {
                type = "opening", warehouseId = shop.WarehouseId, reason = "Opening", requestId = Guid.NewGuid(),
                lines = new[] { new { productId = id, quantity = stock, unitCost = cost } },
            }, Ct), HttpStatusCode.Created);
        }

        return id;
    }

    private static async Task<Guid> CustomerAsync(Shop shop, string name, decimal? creditLimit = null, string? gstin = null)
    {
        var customer = await ReadAsync(await shop.Owner.PostAsJsonAsync(U("/api/v1/customers"), new { name, phone = "9876543210", gstin, creditLimit }, Ct), HttpStatusCode.Created);
        return customer.GetProperty("id").GetGuid();
    }

    private static object Line(Guid productId, decimal quantity, decimal? unitPrice = null, decimal? discountPercent = null, decimal? discountAmount = null) =>
        new { productId, quantity, unitPrice, discountPercent, discountAmount };

    private static object Pay(Guid methodId, decimal amount, string? reference = null) => new { paymentMethodId = methodId, amount, reference };

    private static object Bill(Shop shop, object[] lines, object[]? payments = null, Guid? customerId = null, Guid? clientTransactionId = null, decimal? invoiceDiscount = null, bool? useCredit = null) => new
    {
        clientTransactionId = clientTransactionId ?? Guid.NewGuid(),
        warehouseId = shop.WarehouseId,
        customerId,
        lines,
        invoiceDiscount,
        payments = payments ?? [],
        useCredit,
    };

    private static Task<HttpResponseMessage> PostBillAsync(HttpClient client, object bill) => client.PostAsJsonAsync(U("/api/v1/sales/invoices"), bill, Ct);

    private static async Task<JsonElement> SellAsync(HttpClient client, object bill) => await ReadAsync(await PostBillAsync(client, bill), HttpStatusCode.Created);

    private static async Task<decimal> OnHandAsync(Shop shop, Guid productId) =>
        (await ReadAsync(await shop.Owner.GetAsync(U($"/api/v1/inventory/products/{productId}/stock"), Ct))).GetProperty("onHand").GetDecimal();

    private static async Task<JsonElement> CustomerViewAsync(Shop shop, Guid id) => await ReadAsync(await shop.Owner.GetAsync(U($"/api/v1/customers/{id}"), Ct));

    private async Task<T> ScalarAsync<T>(string sql, Guid tenantId)
    {
        await using var connection = new NpgsqlConnection(api.OwnerConnectionString);
        await connection.OpenAsync(Ct);
        await using var command = new NpgsqlCommand(sql, connection);
        command.Parameters.AddWithValue("t", tenantId);
        return (T)(await command.ExecuteScalarAsync(Ct))!;
    }

    /// <summary>The customer ledger adds up to every customer's balance (no balance moves without an entry).</summary>
    private async Task LedgerAddsUpAsync(Shop shop) =>
        (await ScalarAsync<long>("""
            SELECT count(*) FROM sales.customers c WHERE c.tenant_id = @t AND c.current_balance <>
              (SELECT coalesce(sum(e.debit - e.credit), 0) FROM finance.party_ledger_entries e WHERE e.tenant_id = c.tenant_id AND e.customer_id = c.id)
            """, shop.Tenant.Id)).ShouldBe(0);

    private Task<decimal> CashAsync(Shop shop) =>
        ScalarAsync<decimal>("SELECT current_balance FROM finance.money_accounts WHERE tenant_id = @t AND name = 'Counter cash'", shop.Tenant.Id);

    [Fact]
    public async Task A_paid_bill_takes_stock_out_and_splits_gst_within_the_state()
    {
        // Critical test #4: stock decreases correctly after successful billing.
        using var shop = await ShopAsync();
        var soap = await ProductAsync(shop, "Bath Soap", price: 118m, gst: 18m, stock: 10m, cost: 80m);

        var invoice = await SellAsync(shop.Owner, Bill(shop, [Line(soap, 2)], [Pay(shop.Methods["CASH"], 236m)]));

        invoice.GetProperty("invoiceNo").GetString()!.ShouldStartWith("INV/");
        invoice.GetProperty("invoiceType").GetString().ShouldBe("tax_invoice");
        invoice.GetProperty("isInterstate").GetBoolean().ShouldBeFalse();
        invoice.GetProperty("taxableAmount").GetDecimal().ShouldBe(200m);
        invoice.GetProperty("cgstAmount").GetDecimal().ShouldBe(18m);
        invoice.GetProperty("sgstAmount").GetDecimal().ShouldBe(18m);
        invoice.GetProperty("igstAmount").GetDecimal().ShouldBe(0m);
        invoice.GetProperty("grandTotal").GetDecimal().ShouldBe(236m);
        invoice.GetProperty("paymentStatus").GetString().ShouldBe("paid");
        invoice.GetProperty("seller").GetProperty("gstin").GetString().ShouldBe(GstinFor("27"));
        (await OnHandAsync(shop, soap)).ShouldBe(8m);
        (await CashAsync(shop)).ShouldBe(236m);

        // The ledger row carries the cost of goods sold; the stock ledger still reconciles.
        var cost = await ScalarAsync<decimal>("SELECT cost_total FROM sales.sales_invoices WHERE tenant_id = @t", shop.Tenant.Id);
        cost.ShouldBe(160m);
        (await ReadAsync(await shop.Owner.GetAsync(U("/api/v1/inventory/reconciliation"), Ct))).GetProperty("mismatches").GetArrayLength().ShouldBe(0);
    }

    [Fact]
    public async Task A_customer_in_another_state_pays_igst_and_an_unregistered_shop_issues_a_bill_of_supply()
    {
        using var shop = await ShopAsync();
        var soap = await ProductAsync(shop, "Interstate Soap");
        var karnataka = await CustomerAsync(shop, "Bengaluru Traders", gstin: GstinFor("29"));
        var invoice = await SellAsync(shop.Owner, Bill(shop, [Line(soap, 2)], [Pay(shop.Methods["UPI"], 236m)], karnataka));
        invoice.GetProperty("isInterstate").GetBoolean().ShouldBeTrue();
        invoice.GetProperty("placeOfSupply").GetString().ShouldBe("29");
        invoice.GetProperty("igstAmount").GetDecimal().ShouldBe(36m);
        invoice.GetProperty("cgstAmount").GetDecimal().ShouldBe(0m);
        invoice.GetProperty("customerGstin").GetString().ShouldBe(GstinFor("29"));

        using var plain = await ShopAsync(gst: false);
        var rice = await ProductAsync(plain, "Loose Rice", price: 60m, gst: 5m);
        var bill = await SellAsync(plain.Owner, Bill(plain, [Line(rice, 1)], [Pay(plain.Methods["CASH"], 60m)]));
        bill.GetProperty("invoiceType").GetString().ShouldBe("bill_of_supply");
        bill.GetProperty("cgstAmount").GetDecimal().ShouldBe(0m);
        bill.GetProperty("grandTotal").GetDecimal().ShouldBe(60m);
    }

    [Fact]
    public async Task A_failed_bill_keeps_nothing_not_even_the_invoice_number()
    {
        // Critical test #12: database rollback works when billing fails.
        using var shop = await ShopAsync();
        var plenty = await ProductAsync(shop, "Plenty", stock: 10m);
        var scarce = await ProductAsync(shop, "Scarce", stock: 1m);

        var refused = await ReadAsync(await PostBillAsync(shop.Owner, Bill(shop, [Line(plenty, 3), Line(scarce, 2)], [Pay(shop.Methods["CASH"], 590m)])), HttpStatusCode.Conflict);
        refused.GetProperty("code").GetString().ShouldBe("insufficient_stock");

        (await OnHandAsync(shop, plenty)).ShouldBe(10m);
        (await OnHandAsync(shop, scarce)).ShouldBe(1m);
        (await CashAsync(shop)).ShouldBe(0m);
        (await ScalarAsync<long>("SELECT count(*) FROM sales.sales_invoices WHERE tenant_id = @t", shop.Tenant.Id)).ShouldBe(0);
        (await ScalarAsync<long>("SELECT count(*) FROM sales.sales_payments WHERE tenant_id = @t", shop.Tenant.Id)).ShouldBe(0);
        (await ScalarAsync<long>("SELECT count(*) FROM inventory.stock_transactions WHERE tenant_id = @t AND txn_type = 'sale'", shop.Tenant.Id)).ShouldBe(0);

        // No gap: the next bill gets the first number.
        var invoice = await SellAsync(shop.Owner, Bill(shop, [Line(plenty, 1)], [Pay(shop.Methods["CASH"], 118m)]));
        invoice.GetProperty("invoiceNo").GetString()!.ShouldEndWith("/0001");
    }

    [Fact]
    public async Task Cancelling_an_invoice_returns_stock_at_its_cost_and_refunds_or_credits_the_money()
    {
        // Critical test #6: cancelled invoices reverse stock correctly.
        using var shop = await ShopAsync();
        var soap = await ProductAsync(shop, "Cancel Soap", stock: 10m, cost: 80m);
        var walkIn = await SellAsync(shop.Owner, Bill(shop, [Line(soap, 3)], [Pay(shop.Methods["CASH"], 354m)]));
        (await OnHandAsync(shop, soap)).ShouldBe(7m);

        var id = walkIn.GetProperty("id").GetGuid();
        await shop.Owner.PostAsJsonAsync(U($"/api/v1/sales/invoices/{id}/cancel"), new { reason = "" }, Ct).ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");
        var cancelled = await ReadAsync(await shop.Owner.PostAsJsonAsync(U($"/api/v1/sales/invoices/{id}/cancel"), new { reason = "Wrong item billed" }, Ct));
        cancelled.GetProperty("status").GetString().ShouldBe("cancelled");
        cancelled.GetProperty("amountDue").GetDecimal().ShouldBe(0m);
        cancelled.GetProperty("invoiceNo").GetString().ShouldBe(walkIn.GetProperty("invoiceNo").GetString());
        (await OnHandAsync(shop, soap)).ShouldBe(10m);
        (await CashAsync(shop)).ShouldBe(0m); // a walk-in is always refunded
        (await ScalarAsync<decimal>("SELECT unit_cost FROM inventory.stock_transactions WHERE tenant_id = @t AND txn_type = 'sale_cancel'", shop.Tenant.Id)).ShouldBe(80m);
        await shop.Owner.PostAsJsonAsync(U($"/api/v1/sales/invoices/{id}/cancel"), new { reason = "Again" }, Ct).ShouldFailAsync(HttpStatusCode.Conflict, "invalid_status_transition");

        // A customer's payment stays with them as credit, and their next bill uses it.
        var customer = await CustomerAsync(shop, "Credit Keeper");
        var sale = await SellAsync(shop.Owner, Bill(shop, [Line(soap, 1)], [Pay(shop.Methods["CASH"], 118m)], customer));
        await ReadAsync(await shop.Owner.PostAsJsonAsync(U($"/api/v1/sales/invoices/{sale.GetProperty("id").GetGuid()}/cancel"), new { reason = "Changed mind" }, Ct));
        var view = await CustomerViewAsync(shop, customer);
        view.GetProperty("balance").GetDecimal().ShouldBe(-118m);
        view.GetProperty("unusedCredit").GetDecimal().ShouldBe(118m);
        (await CashAsync(shop)).ShouldBe(118m);

        var next = await SellAsync(shop.Owner, Bill(shop, [Line(soap, 1)], [], customer, useCredit: true));
        next.GetProperty("paymentStatus").GetString().ShouldBe("paid");
        (await CustomerViewAsync(shop, customer)).GetProperty("balance").GetDecimal().ShouldBe(0m);
        (await OnHandAsync(shop, soap)).ShouldBe(9m);
        await LedgerAddsUpAsync(shop);
        (await ReadAsync(await shop.Owner.GetAsync(U("/api/v1/inventory/reconciliation"), Ct))).GetProperty("mismatches").GetArrayLength().ShouldBe(0);
    }

    [Fact]
    public async Task Partial_payments_keep_every_balance_right()
    {
        // Critical test #11: partial payments maintain accurate balances.
        using var shop = await ShopAsync();
        var item = await ProductAsync(shop, "Credit Item", price: 1000m, gst: 0m, stock: 20m);
        var customer = await CustomerAsync(shop, "Ramesh Kirana", creditLimit: 5000m);

        var first = await SellAsync(shop.Owner, Bill(shop, [Line(item, 2)], [Pay(shop.Methods["CASH"], 500m)], customer));
        first.GetProperty("paymentStatus").GetString().ShouldBe("partial");
        first.GetProperty("amountDue").GetDecimal().ShouldBe(1500m);
        var second = await SellAsync(shop.Owner, Bill(shop, [Line(item, 1)], [], customer));
        second.GetProperty("paymentStatus").GetString().ShouldBe("unpaid");
        (await CustomerViewAsync(shop, customer)).GetProperty("balance").GetDecimal().ShouldBe(2500m);

        // 2000 received: oldest invoice first (1500), the rest (500) on the second.
        var collected = await ReadAsync(await shop.Owner.PostAsJsonAsync(U("/api/v1/sales/payments"), new
        {
            clientTransactionId = Guid.NewGuid(), customerId = customer, paymentMethodId = shop.Methods["UPI"], amount = 2000m,
        }, Ct), HttpStatusCode.Created);
        collected.GetProperty("customerBalance").GetDecimal().ShouldBe(500m);
        var allocations = collected.GetProperty("payment").GetProperty("allocations").EnumerateArray().ToList();
        allocations.Select(a => a.GetProperty("amount").GetDecimal()).ShouldBe([1500m, 500m], ignoreOrder: true);

        var firstNow = await ReadAsync(await shop.Owner.GetAsync(U($"/api/v1/sales/invoices/{first.GetProperty("id").GetGuid()}"), Ct));
        firstNow.GetProperty("paymentStatus").GetString().ShouldBe("paid");
        var secondNow = await ReadAsync(await shop.Owner.GetAsync(U($"/api/v1/sales/invoices/{second.GetProperty("id").GetGuid()}"), Ct));
        secondNow.GetProperty("amountDue").GetDecimal().ShouldBe(500m);
        secondNow.GetProperty("paymentStatus").GetString().ShouldBe("partial");

        // Paying more than is due leaves an advance; the ledger always adds up.
        var more = await ReadAsync(await shop.Owner.PostAsJsonAsync(U("/api/v1/sales/payments"), new
        {
            clientTransactionId = Guid.NewGuid(), customerId = customer, paymentMethodId = shop.Methods["CASH"], amount = 800m,
        }, Ct), HttpStatusCode.Created);
        more.GetProperty("customerBalance").GetDecimal().ShouldBe(-300m);
        more.GetProperty("payment").GetProperty("unallocated").GetDecimal().ShouldBe(300m);
        var ledger = await ReadAsync(await shop.Owner.GetAsync(U($"/api/v1/customers/{customer}/ledger"), Ct));
        ledger.GetProperty("entries").GetProperty("items")[0].GetProperty("balanceAfter").GetDecimal().ShouldBe(-300m);
        (await ScalarAsync<long>("SELECT count(*) FROM sales.sales_invoices WHERE tenant_id = @t AND amount_due <> grand_total - amount_paid - amount_credited", shop.Tenant.Id)).ShouldBe(0);
        await LedgerAddsUpAsync(shop);
    }

    [Fact]
    public async Task Credit_is_refused_for_walk_ins_customers_without_a_limit_and_above_the_limit()
    {
        using var shop = await ShopAsync();
        var item = await ProductAsync(shop, "Limit Item", price: 1000m, gst: 0m, stock: 20m);
        await PostBillAsync(shop.Owner, Bill(shop, [Line(item, 1)], [Pay(shop.Methods["CASH"], 400m)])).ShouldFailAsync(HttpStatusCode.UnprocessableEntity, "credit_not_allowed");
        await PostBillAsync(shop.Owner, Bill(shop, [Line(item, 1)], [Pay(shop.Methods["CASH"], 1200m)])).ShouldFailAsync(HttpStatusCode.UnprocessableEntity, "overpayment");

        var cashOnly = await CustomerAsync(shop, "Cash Only");
        await PostBillAsync(shop.Owner, Bill(shop, [Line(item, 1)], [], cashOnly)).ShouldFailAsync(HttpStatusCode.UnprocessableEntity, "credit_not_allowed");

        var limited = await CustomerAsync(shop, "Limited", creditLimit: 1500m);
        await SellAsync(shop.Owner, Bill(shop, [Line(item, 1)], [], limited));
        await PostBillAsync(shop.Owner, Bill(shop, [Line(item, 1)], [], limited)).ShouldFailAsync(HttpStatusCode.UnprocessableEntity, "credit_limit_exceeded");
        await SellAsync(shop.Owner, Bill(shop, [Line(item, 1)], [Pay(shop.Methods["CASH"], 500m)], limited)); // exactly at the limit
        (await OnHandAsync(shop, item)).ShouldBe(18m);
        (await CustomerViewAsync(shop, limited)).GetProperty("balance").GetDecimal().ShouldBe(1500m);
    }

    [Fact]
    public async Task The_same_bill_sent_twice_is_saved_once()
    {
        using var shop = await ShopAsync();
        var soap = await ProductAsync(shop, "Retry Soap", stock: 10m);
        var txn = Guid.NewGuid();
        var bill = Bill(shop, [Line(soap, 1)], [Pay(shop.Methods["CASH"], 118m)], clientTransactionId: txn);

        var responses = await Task.WhenAll(Enumerable.Range(0, 5).Select(async _ =>
        {
            using var client = api.ClientWith(shop.Tenant.AdminToken);
            return await PostBillAsync(client, bill);
        }));
        responses.Count(r => r.StatusCode == HttpStatusCode.Created).ShouldBe(1);
        responses.Count(r => r.StatusCode == HttpStatusCode.OK).ShouldBe(4);
        var ids = await Task.WhenAll(responses.Select(async r => (await ReadAsync(r, r.StatusCode)).GetProperty("id").GetGuid()));
        ids.Distinct().Count().ShouldBe(1);
        (await OnHandAsync(shop, soap)).ShouldBe(9m);
        (await CashAsync(shop)).ShouldBe(118m);
    }

    [Fact]
    public async Task Price_changes_and_big_discounts_need_permission_on_the_server()
    {
        using var shop = await ShopAsync();
        var soap = await ProductAsync(shop, "Priced Soap", price: 118m, stock: 20m, minPrice: 100m, mrp: 120m);
        var (_, token) = await CreateUserAsync(api, shop.Tenant, [shop.BranchId], "BILLING_OPERATOR");
        using var cashier = api.ClientWith(token);

        await PostBillAsync(cashier, Bill(shop, [Line(soap, 1, unitPrice: 110m)], [Pay(shop.Methods["CASH"], 110m)])).ShouldFailAsync(HttpStatusCode.Forbidden, "permission_denied");
        await PostBillAsync(cashier, Bill(shop, [Line(soap, 1, discountPercent: 20m)], [Pay(shop.Methods["CASH"], 94.4m)])).ShouldFailAsync(HttpStatusCode.Forbidden, "permission_denied");
        await PostBillAsync(cashier, Bill(shop, [Line(soap, 1)], [Pay(shop.Methods["CASH"], 98m)], invoiceDiscount: 20m)).ShouldFailAsync(HttpStatusCode.Forbidden, "permission_denied");
        var ok = await SellAsync(cashier, Bill(shop, [Line(soap, 1, discountPercent: 10m)], [Pay(shop.Methods["CASH"], 106m)]));
        ok.GetProperty("grandTotal").GetDecimal().ShouldBe(106m); // 106.20 rounded to the rupee
        ok.GetProperty("roundOff").GetDecimal().ShouldBe(-0.2m);

        // The owner may change the price, but never above the MRP.
        var changed = await SellAsync(shop.Owner, Bill(shop, [Line(soap, 1, unitPrice: 105m)], [Pay(shop.Methods["CASH"], 105m)]));
        changed.GetProperty("lines")[0].GetProperty("priceOverridden").GetBoolean().ShouldBeTrue();
        await PostBillAsync(shop.Owner, Bill(shop, [Line(soap, 1, unitPrice: 125m)], [Pay(shop.Methods["CASH"], 125m)])).ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");

        // The cashier cannot cancel or reprint, and cannot set credit limits.
        var id = ok.GetProperty("id").GetGuid();
        await cashier.PostAsJsonAsync(U($"/api/v1/sales/invoices/{id}/cancel"), new { reason = "x" }, Ct).ShouldFailAsync(HttpStatusCode.Forbidden, "permission_denied");
        await cashier.PostAsJsonAsync(U("/api/v1/customers"), new { name = "Big Buyer", creditLimit = 10000m }, Ct).ShouldFailAsync(HttpStatusCode.Forbidden, "permission_denied");
        await ReadAsync(await cashier.GetAsync(U($"/api/v1/sales/invoices/{id}/print"), Ct));
    }

    [Fact]
    public async Task Another_business_sees_none_of_it_and_switching_sales_off_keeps_the_data()
    {
        using var shop = await ShopAsync();
        using var other = await ShopAsync();
        var soap = await ProductAsync(shop, "Private Soap");
        var customer = await CustomerAsync(shop, "Private Customer", creditLimit: 1000m);
        var invoice = await SellAsync(shop.Owner, Bill(shop, [Line(soap, 1)], [Pay(shop.Methods["CASH"], 118m)], customer));
        var id = invoice.GetProperty("id").GetGuid();

        await other.Owner.GetAsync(U($"/api/v1/sales/invoices/{id}"), Ct).ShouldFailAsync(HttpStatusCode.NotFound, "not_found");
        await other.Owner.PostAsJsonAsync(U($"/api/v1/sales/invoices/{id}/cancel"), new { reason = "x" }, Ct).ShouldFailAsync(HttpStatusCode.NotFound, "not_found");
        await other.Owner.GetAsync(U($"/api/v1/customers/{customer}"), Ct).ShouldFailAsync(HttpStatusCode.NotFound, "not_found");
        (await ReadAsync(await other.Owner.GetAsync(U("/api/v1/sales/invoices"), Ct))).GetProperty("totalCount").GetInt32().ShouldBe(0);
        await PostBillAsync(other.Owner, Bill(other, [Line(soap, 1)], [Pay(other.Methods["CASH"], 118m)])).ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");
        await PostBillAsync(other.Owner, Bill(other, [Line(soap, 1)], [Pay(other.Methods["CASH"], 118m)], customer)).ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");
        var theirs = await ProductAsync(other, "Their Soap");
        await PostBillAsync(other.Owner, Bill(other, [Line(theirs, 1)], [Pay(shop.Methods["CASH"], 118m)])).ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");

        await SetFeatureAsync(api, shop.Tenant.Id, "SALES", enable: false, cascade: true);
        await shop.Owner.GetAsync(U("/api/v1/sales/invoices"), Ct).ShouldFailAsync(HttpStatusCode.Forbidden, "feature_disabled");
        await PostBillAsync(shop.Owner, Bill(shop, [Line(soap, 1)], [Pay(shop.Methods["CASH"], 118m)])).ShouldFailAsync(HttpStatusCode.Forbidden, "feature_disabled");
        (await ScalarAsync<long>("SELECT count(*) FROM sales.sales_invoices WHERE tenant_id = @t", shop.Tenant.Id)).ShouldBe(1);
        await SetFeatureAsync(api, shop.Tenant.Id, "SALES", enable: true);
        (await ReadAsync(await shop.Owner.GetAsync(U($"/api/v1/sales/invoices/{id}"), Ct))).GetProperty("grandTotal").GetDecimal().ShouldBe(118m);
    }

    [Fact]
    public async Task Issued_invoices_and_ledgers_cannot_be_rewritten_even_in_the_database()
    {
        using var shop = await ShopAsync();
        var soap = await ProductAsync(shop, "Locked Soap");
        var customer = await CustomerAsync(shop, "Locked Customer");
        await SellAsync(shop.Owner, Bill(shop, [Line(soap, 1)], [Pay(shop.Methods["CASH"], 118m)], customer));

        await using var connection = new NpgsqlConnection(api.OwnerConnectionString);
        await connection.OpenAsync(Ct);
        foreach (var sql in new[]
        {
            "UPDATE sales.sales_invoices SET grand_total = 1 WHERE tenant_id = @t",
            "DELETE FROM sales.sales_invoices WHERE tenant_id = @t",
            "UPDATE sales.sales_invoice_items SET unit_price = 1 WHERE tenant_id = @t",
            "DELETE FROM sales.sales_invoice_items WHERE tenant_id = @t",
            "UPDATE finance.party_ledger_entries SET credit = 0 WHERE tenant_id = @t",
            "DELETE FROM finance.payment_transactions WHERE tenant_id = @t",
        })
        {
            await using var command = new NpgsqlCommand(sql, connection);
            command.Parameters.AddWithValue("t", shop.Tenant.Id);
            await Should.ThrowAsync<PostgresException>(() => command.ExecuteNonQueryAsync(Ct));
        }

        // The app's own database role has no right to change the ledgers at all.
        await using var app = new NpgsqlConnection(api.AppConnectionString);
        await app.OpenAsync(Ct);
        await using var denied = new NpgsqlCommand("UPDATE finance.party_ledger_entries SET credit = 0", app);
        (await Should.ThrowAsync<PostgresException>(() => denied.ExecuteNonQueryAsync(Ct))).SqlState.ShouldBe(PostgresErrorCodes.InsufficientPrivilege);
    }

    [Fact]
    public async Task Customers_are_validated_and_found_on_the_billing_screen()
    {
        using var shop = await ShopAsync();
        var bad = await ReadAsync(await shop.Owner.PostAsJsonAsync(U("/api/v1/customers"), new { name = "", phone = "12", gstin = "INVALIDGSTIN123", postalCode = "12" }, Ct), HttpStatusCode.BadRequest);
        var fields = bad.GetProperty("fields");
        fields.TryGetProperty("name", out _).ShouldBeTrue();
        fields.TryGetProperty("phone", out _).ShouldBeTrue();
        fields.TryGetProperty("gstin", out _).ShouldBeTrue();
        fields.TryGetProperty("postalCode", out _).ShouldBeTrue();

        var created = await ReadAsync(await shop.Owner.PostAsJsonAsync(U("/api/v1/customers"), new
        {
            name = "Sharma Stores", phone = "98765 43210", gstin = GstinFor("24").ToLowerInvariant(), openingBalance = 750m, code = "c001",
        }, Ct), HttpStatusCode.Created);
        created.GetProperty("stateCode").GetString().ShouldBe("24");
        created.GetProperty("code").GetString().ShouldBe("C001");
        created.GetProperty("balance").GetDecimal().ShouldBe(750m);
        await shop.Owner.PostAsJsonAsync(U("/api/v1/customers"), new { name = "Copy", code = "C001" }, Ct).ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");

        var found = await ReadAsync(await shop.Owner.GetAsync(U("/api/v1/customers/lookup?q=43210"), Ct));
        found.GetArrayLength().ShouldBe(1);
        var id = created.GetProperty("id").GetGuid();
        var update = await shop.Owner.PutAsJsonAsync(U($"/api/v1/customers/{id}"), new { name = "Sharma Stores", version = 1u, isActive = false }, Ct);
        await ReadAsync(update, HttpStatusCode.Conflict);
        var current = await CustomerViewAsync(shop, id);
        var saved = await ReadAsync(await shop.Owner.PutAsJsonAsync(U($"/api/v1/customers/{id}"), new
        {
            name = "Sharma Stores", gstin = GstinFor("24"), version = current.GetProperty("version").GetUInt32(), isActive = false,
        }, Ct));
        saved.GetProperty("isActive").GetBoolean().ShouldBeFalse();
        (await ReadAsync(await shop.Owner.GetAsync(U("/api/v1/customers/lookup?q=Sharma"), Ct))).GetArrayLength().ShouldBe(0);
        await LedgerAddsUpAsync(shop);
    }
}
