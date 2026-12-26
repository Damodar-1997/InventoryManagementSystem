using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Inventory.Infrastructure.WhatsApp;
using Inventory.IntegrationTests.Support;
using Microsoft.Extensions.DependencyInjection;
using static Inventory.IntegrationTests.Support.Api;

namespace Inventory.IntegrationTests;

/// <summary>
/// Automatic WhatsApp messages to customers through each business's own WhatsApp Business number (Meta Cloud API):
/// the connection settings (token never returned), bills and receipts sent by themselves, due reminders, failures, and
/// automatic e-mail for a walk-in customer's address. Meta is replaced by the outbox's pickup directory.
/// </summary>
public class WhatsAppTests(PostgresApi api)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private sealed record Shop(TestTenant Tenant, HttpClient Owner, Guid WarehouseId, Guid BranchId, Guid PcsUnit, Guid CashMethod, string Name) : IDisposable
    {
        public void Dispose() => Owner.Dispose();
    }

    private async Task<Shop> ShopAsync(bool connect = true, string? receiptTemplate = "payment_received", string? reminderTemplate = "payment_reminder")
    {
        var tenant = await CreateTenantAsync(api);
        var owner = api.ClientWith(tenant.AdminToken);
        var setup = await ReadAsync(await owner.GetAsync(U("/api/v1/sales/billing/setup"), Ct));
        var warehouse = setup.GetProperty("warehouses").EnumerateArray().First();
        var cash = setup.GetProperty("paymentMethods").EnumerateArray().First(m => m.GetProperty("code").GetString() == "CASH").GetProperty("id").GetGuid();
        var units = await CatalogTests.UnitsAsync(owner);
        var name = (await ReadAsync(await owner.GetAsync(U("/api/v1/me/context"), Ct))).GetProperty("tenant").GetProperty("displayName").GetString()!;
        var shop = new Shop(tenant, owner, warehouse.GetProperty("id").GetGuid(), warehouse.GetProperty("branchId").GetGuid(), units["PCS"], cash, name);
        if (connect)
        {
            await ReadAsync(await owner.PutAsJsonAsync(U("/api/v1/settings/whatsapp"), new
            {
                phoneNumberId = "106540352242922", accessToken = "EAAG-secret-token-1", billTemplate = "bill_ready",
                receiptTemplate, reminderTemplate, languageCode = "en",
            }, Ct));
        }

        return shop;
    }

    private static async Task<Guid> ProductAsync(Shop shop, string name = "Tea 250g")
    {
        var product = await ReadAsync(await shop.Owner.PostAsJsonAsync(U("/api/v1/products"), new
        {
            name, baseUnitId = shop.PcsUnit, purchasePrice = 80m, sellingPrice = 100m, gstRate = 0m, priceIncludesTax = true,
        }, Ct), HttpStatusCode.Created);
        var id = product.GetProperty("id").GetGuid();
        await ReadAsync(await shop.Owner.PostAsJsonAsync(U("/api/v1/inventory/adjustments"), new
        {
            type = "opening", warehouseId = shop.WarehouseId, reason = "Opening", requestId = Guid.NewGuid(),
            lines = new[] { new { productId = id, quantity = 50m, unitCost = 80m } },
        }, Ct), HttpStatusCode.Created);
        return id;
    }

    private static async Task<Guid> CustomerAsync(Shop shop, string name, string? phone, string? email = null) =>
        (await ReadAsync(await shop.Owner.PostAsJsonAsync(U("/api/v1/customers"), new { name, phone, email, creditLimit = 10000m }, Ct), HttpStatusCode.Created))
        .GetProperty("id").GetGuid();

    private static async Task<JsonElement> SellAsync(
        Shop shop, Guid productId, decimal quantity, decimal paid, Guid? customerId = null, string? walkInName = null, string? walkInPhone = null, string? walkInEmail = null) =>
        await ReadAsync(await shop.Owner.PostAsJsonAsync(U("/api/v1/sales/invoices"), new
        {
            clientTransactionId = Guid.NewGuid(),
            warehouseId = shop.WarehouseId,
            customerId,
            customerName = walkInName,
            customerPhone = walkInPhone,
            customerEmail = walkInEmail,
            lines = new[] { new { productId, quantity } },
            payments = paid > 0 ? new[] { new { paymentMethodId = shop.CashMethod, amount = paid } } : [],
        }, Ct), HttpStatusCode.Created);

    private static async Task<List<JsonElement>> WhatsAppOfAsync(Shop shop, Guid invoiceId) =>
        [.. (await ReadAsync(await shop.Owner.GetAsync(U($"/api/v1/sales/invoices/{invoiceId}/whatsapp"), Ct))).EnumerateArray()];

    private async Task<JsonElement> SentBodyAsync(Guid messageId)
    {
        await api.Services.GetRequiredService<WhatsAppOutboxWorker>().RunOnceAsync(Ct);
        var file = Path.Combine(api.WhatsAppPickupDirectory, $"{messageId:N}.json");
        File.Exists(file).ShouldBeTrue("the outbox sent the message");
        using var doc = JsonDocument.Parse(await File.ReadAllTextAsync(file, Ct));
        return doc.RootElement.Clone();
    }

    private static string[] Values(JsonElement body) =>
        [.. body.GetProperty("template").GetProperty("components")[0].GetProperty("parameters").EnumerateArray().Select(p => p.GetProperty("text").GetString()!)];

    [Fact]
    public async Task The_connection_is_checked_and_the_access_token_never_comes_back()
    {
        using var shop = await ShopAsync(connect: false);
        var empty = await ReadAsync(await shop.Owner.GetAsync(U("/api/v1/settings/whatsapp"), Ct));
        empty.GetProperty("configured").GetBoolean().ShouldBeFalse();

        await shop.Owner.PutAsJsonAsync(U("/api/v1/settings/whatsapp"), new { phoneNumberId = "+91 98765 43210", accessToken = "tok", billTemplate = "bill_ready" }, Ct)
            .ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");
        await shop.Owner.PutAsJsonAsync(U("/api/v1/settings/whatsapp"), new { phoneNumberId = "106540352242922", accessToken = "tok", billTemplate = "Bill Ready!" }, Ct)
            .ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");
        await shop.Owner.PutAsJsonAsync(U("/api/v1/settings/whatsapp"), new { phoneNumberId = "106540352242922", billTemplate = "bill_ready" }, Ct)
            .ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");

        var saved = await ReadAsync(await shop.Owner.PutAsJsonAsync(U("/api/v1/settings/whatsapp"), new
        {
            phoneNumberId = "106540352242922", accessToken = "EAAG-secret-token-1", billTemplate = "bill_ready", languageCode = "en_US",
        }, Ct));
        saved.GetProperty("configured").GetBoolean().ShouldBeTrue();
        saved.GetProperty("hasAccessToken").GetBoolean().ShouldBeTrue();
        var raw = await (await shop.Owner.GetAsync(U("/api/v1/settings/whatsapp"), Ct)).Content.ReadAsStringAsync(Ct);
        raw.ShouldNotContain("EAAG-secret-token-1");
        raw.ShouldNotContain("\"accessToken\"");

        // Saving again without a token keeps the saved one.
        var kept = await ReadAsync(await shop.Owner.PutAsJsonAsync(U("/api/v1/settings/whatsapp"), new { phoneNumberId = "106540352242922", billTemplate = "bill_ready_v2" }, Ct));
        kept.GetProperty("hasAccessToken").GetBoolean().ShouldBeTrue();

        var (_, cashierToken) = await CreateUserAsync(api, shop.Tenant, [shop.BranchId], "BILLING_OPERATOR");
        using var cashier = api.ClientWith(cashierToken);
        (await cashier.PutAsJsonAsync(U("/api/v1/settings/whatsapp"), new { phoneNumberId = "1", accessToken = "x", billTemplate = "x" }, Ct)).StatusCode
            .ShouldBe(HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task A_bill_goes_to_the_customers_whatsapp_by_itself_with_the_template_values()
    {
        using var shop = await ShopAsync();
        var product = await ProductAsync(shop);
        var customer = await CustomerAsync(shop, "Ravi Kumar", "098765 43210");

        var setup = await ReadAsync(await shop.Owner.GetAsync(U("/api/v1/sales/billing/setup"), Ct));
        setup.GetProperty("messaging").GetProperty("whatsAppBillsAutomatic").GetBoolean().ShouldBeTrue();

        var bill = await SellAsync(shop, product, 3, paid: 100, customerId: customer);
        var number = bill.GetProperty("invoiceNo").GetString()!;
        var queued = (await WhatsAppOfAsync(shop, bill.GetProperty("id").GetGuid())).ShouldHaveSingleItem();
        queued.GetProperty("status").GetString().ShouldBe("pending");
        queued.GetProperty("toNumber").GetString().ShouldBe("919876543210");

        var body = await SentBodyAsync(queued.GetProperty("id").GetGuid());
        body.GetProperty("to").GetString().ShouldBe("919876543210");
        body.GetProperty("template").GetProperty("name").GetString().ShouldBe("bill_ready");
        body.GetProperty("template").GetProperty("language").GetProperty("code").GetString().ShouldBe("en");
        Values(body).ShouldBe(["Ravi Kumar", shop.Name, number, "₹300.00", "₹200.00"]);
        (await WhatsAppOfAsync(shop, bill.GetProperty("id").GetGuid())).ShouldHaveSingleItem().GetProperty("status").GetString().ShouldBe("sent");

        // A walk-in with a mobile number gets it too; a landline or no number gets nothing.
        var walkIn = await SellAsync(shop, product, 1, paid: 100, walkInName: "Meena", walkInPhone: "+91 91234 56789");
        (await WhatsAppOfAsync(shop, walkIn.GetProperty("id").GetGuid())).ShouldHaveSingleItem().GetProperty("toNumber").GetString().ShouldBe("919123456789");
        var landline = await SellAsync(shop, product, 1, paid: 100, walkInPhone: "020 2345 6789");
        (await WhatsAppOfAsync(shop, landline.GetProperty("id").GetGuid())).ShouldBeEmpty();

        // Another business can neither see nor send it.
        var other = await CreateTenantAsync(api);
        using var otherOwner = api.ClientWith(other.AdminToken);
        await otherOwner.GetAsync(U($"/api/v1/sales/invoices/{bill.GetProperty("id").GetGuid()}/whatsapp"), Ct).ShouldFailAsync(HttpStatusCode.NotFound, "not_found");
        await otherOwner.PostAsJsonAsync(U($"/api/v1/sales/invoices/{bill.GetProperty("id").GetGuid()}/whatsapp"), new { to = (string?)null }, Ct)
            .ShouldFailAsync(HttpStatusCode.NotFound, "not_found");
    }

    [Fact]
    public async Task Nothing_is_sent_by_itself_when_the_business_turns_it_off_or_has_not_connected()
    {
        using var unconnected = await ShopAsync(connect: false);
        var tea = await ProductAsync(unconnected);
        var bill = await SellAsync(unconnected, tea, 1, paid: 100, walkInPhone: "9876543210");
        (await WhatsAppOfAsync(unconnected, bill.GetProperty("id").GetGuid())).ShouldBeEmpty();
        await unconnected.Owner.PostAsJsonAsync(U($"/api/v1/sales/invoices/{bill.GetProperty("id").GetGuid()}/whatsapp"), new { to = (string?)null }, Ct)
            .ShouldFailAsync(HttpStatusCode.UnprocessableEntity, "whatsapp_not_configured");

        using var shop = await ShopAsync();
        var product = await ProductAsync(shop);
        var settings = await ReadAsync(await shop.Owner.GetAsync(U("/api/v1/notifications/settings"), Ct));
        var off = JsonSerializer.Deserialize<Dictionary<string, object>>(settings.GetRawText())!;
        off["whatsAppBillsAutomatically"] = false;
        await ReadAsync(await shop.Owner.PutAsJsonAsync(U("/api/v1/notifications/settings"), off, Ct));
        var quiet = await SellAsync(shop, product, 1, paid: 100, walkInPhone: "9876543210");
        (await WhatsAppOfAsync(shop, quiet.GetProperty("id").GetGuid())).ShouldBeEmpty();

        // It can still be sent by hand, to the bill's number or another one.
        var sent = await ReadAsync(await shop.Owner.PostAsJsonAsync(U($"/api/v1/sales/invoices/{quiet.GetProperty("id").GetGuid()}/whatsapp"), new { to = (string?)null }, Ct));
        sent.GetProperty("toNumber").GetString().ShouldBe("919876543210");
        await shop.Owner.PostAsJsonAsync(U($"/api/v1/sales/invoices/{quiet.GetProperty("id").GetGuid()}/whatsapp"), new { to = "12345" }, Ct)
            .ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");
    }

    [Fact]
    public async Task A_payment_receipt_goes_out_by_itself_with_the_balance_left()
    {
        using var shop = await ShopAsync();
        var product = await ProductAsync(shop);
        var customer = await CustomerAsync(shop, "Ravi Kumar", "9876543210");
        await SellAsync(shop, product, 5, paid: 0, customerId: customer); // ₹500 on credit

        var receipt = await ReadAsync(await shop.Owner.PostAsJsonAsync(U("/api/v1/sales/payments"), new
        {
            clientTransactionId = Guid.NewGuid(), customerId = customer, paymentMethodId = shop.CashMethod, amount = 200m,
        }, Ct), HttpStatusCode.Created);
        var receiptNo = receipt.GetProperty("payment").GetProperty("receiptNo").GetString()!;

        await api.Services.GetRequiredService<WhatsAppOutboxWorker>().RunOnceAsync(Ct);
        var bodies = Directory.GetFiles(api.WhatsAppPickupDirectory, "*.json")
            .Select(f => JsonDocument.Parse(File.ReadAllText(f)).RootElement)
            .Where(b => b.GetProperty("template").GetProperty("name").GetString() == "payment_received" && Values(b)[3] == receiptNo)
            .ToList();
        Values(bodies.ShouldHaveSingleItem()).ShouldBe(["Ravi Kumar", shop.Name, "₹200.00", receiptNo, "₹300.00"]);
    }

    [Fact]
    public async Task A_due_reminder_needs_its_template_and_something_due()
    {
        using var shop = await ShopAsync(reminderTemplate: null);
        var product = await ProductAsync(shop);
        var customer = await CustomerAsync(shop, "Ravi Kumar", "9876543210");
        await shop.Owner.PostAsJsonAsync(U($"/api/v1/customers/{customer}/whatsapp-reminder"), new { to = (string?)null }, Ct)
            .ShouldFailAsync(HttpStatusCode.UnprocessableEntity, "whatsapp_template_missing");

        await ReadAsync(await shop.Owner.PutAsJsonAsync(U("/api/v1/settings/whatsapp"), new
        {
            phoneNumberId = "106540352242922", billTemplate = "bill_ready", reminderTemplate = "payment_reminder", languageCode = "en",
        }, Ct));
        await shop.Owner.PostAsJsonAsync(U($"/api/v1/customers/{customer}/whatsapp-reminder"), new { to = (string?)null }, Ct)
            .ShouldFailAsync(HttpStatusCode.UnprocessableEntity, "nothing_due");

        await SellAsync(shop, product, 4, paid: 0, customerId: customer);
        var reminder = await ReadAsync(await shop.Owner.PostAsJsonAsync(U($"/api/v1/customers/{customer}/whatsapp-reminder"), new { to = (string?)null }, Ct));
        Values(await SentBodyAsync(reminder.GetProperty("id").GetGuid())).ShouldBe(["Ravi Kumar", shop.Name, "₹400.00"]);
    }

    [Fact]
    public async Task A_message_that_cannot_be_sent_is_kept_as_failed_and_the_sender_is_told()
    {
        using var shop = await ShopAsync();
        var product = await ProductAsync(shop);
        var bill = await SellAsync(shop, product, 1, paid: 100, walkInPhone: "9876543210");

        // WhatsApp is disconnected before the outbox runs: the message fails for good, with the reason.
        await ReadAsync(await shop.Owner.PutAsJsonAsync(U("/api/v1/settings/whatsapp"), new { phoneNumberId = "" }, Ct));
        await api.Services.GetRequiredService<WhatsAppOutboxWorker>().RunOnceAsync(Ct);
        var failed = (await WhatsAppOfAsync(shop, bill.GetProperty("id").GetGuid())).ShouldHaveSingleItem();
        failed.GetProperty("status").GetString().ShouldBe("failed");
        failed.GetProperty("lastError").GetString()!.ShouldContain("not connected");

        var notes = await ReadAsync(await shop.Owner.GetAsync(U("/api/v1/notifications?pageSize=50"), Ct));
        notes.GetProperty("items").EnumerateArray().ShouldContain(n => n.GetProperty("type").GetString() == "whatsapp_failed");
    }

    [Fact]
    public async Task A_walk_in_customers_email_gets_the_bill_by_itself()
    {
        using var shop = await ShopAsync(connect: false);
        var product = await ProductAsync(shop);
        await ReadAsync(await shop.Owner.PutAsJsonAsync(U("/api/v1/settings/email"), new
        {
            host = "smtp.example.com", port = 587, security = "starttls", userName = "bills@example.com", password = "app-password-1", fromAddress = "bills@example.com",
        }, Ct));

        await shop.Owner.PostAsJsonAsync(U("/api/v1/sales/invoices"), new
        {
            clientTransactionId = Guid.NewGuid(), warehouseId = shop.WarehouseId, customerEmail = "not-an-email",
            lines = new[] { new { productId = product, quantity = 1m } }, payments = new[] { new { paymentMethodId = shop.CashMethod, amount = 100m } },
        }, Ct).ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");

        var bill = await SellAsync(shop, product, 1, paid: 100, walkInName: "Meena", walkInEmail: "Meena@Example.com");
        var emails = await ReadAsync(await shop.Owner.GetAsync(U($"/api/v1/sales/invoices/{bill.GetProperty("id").GetGuid()}/emails"), Ct));
        emails.EnumerateArray().ShouldHaveSingleItem().GetProperty("toAddress").GetString().ShouldBe("meena@example.com");
    }

    [Fact]
    public async Task Meta_errors_become_clear_reasons_and_only_temporary_ones_are_retried()
    {
        WhatsAppSender.Failure(HttpStatusCode.Unauthorized, """{"error":{"message":"Invalid OAuth access token.","code":190}}""").Permanent.ShouldBeTrue();
        WhatsAppSender.Failure(HttpStatusCode.BadRequest, """{"error":{"message":"(#132001) Template name does not exist","code":132001}}""").Message.ShouldContain("template");
        WhatsAppSender.Failure(HttpStatusCode.BadRequest, """{"error":{"code":131026,"error_data":{"details":"Message undeliverable"}}}""").Permanent.ShouldBeTrue();
        WhatsAppSender.Failure(HttpStatusCode.BadRequest, """{"error":{"code":130429}}""").Permanent.ShouldBeFalse();
        WhatsAppSender.Failure(HttpStatusCode.ServiceUnavailable, "<html>down</html>").Permanent.ShouldBeFalse();

        // The real request: the business's number id in the address, its token as a bearer token, a template body.
        HttpRequestMessage? seen = null;
        string? sentBody = null;
        using var handler = new FakeMeta(async request =>
        {
            seen = request;
            sentBody = await request.Content!.ReadAsStringAsync(Ct);
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("""{"messages":[{"id":"wamid.ABC"}]}""") };
        });
        using var http = new HttpClient(handler);
        var sender = new WhatsAppSender(http, new WhatsAppOptions { ApiVersion = "v23.0" });
        var id = await sender.SendTemplateAsync(new WhatsAppConnection("1065403", "tok-1"), "919876543210", "bill_ready", "en", ["Ravi", "₹10.00"], Guid.NewGuid(), Ct);
        id.ShouldBe("wamid.ABC");
        seen!.RequestUri!.ToString().ShouldBe("https://graph.facebook.com/v23.0/1065403/messages");
        seen.Headers.Authorization!.ToString().ShouldBe("Bearer tok-1");
        using var doc = JsonDocument.Parse(sentBody!);
        doc.RootElement.GetProperty("messaging_product").GetString().ShouldBe("whatsapp");
        Values(doc.RootElement).ShouldBe(["Ravi", "₹10.00"]);
    }

    private sealed class FakeMeta(Func<HttpRequestMessage, Task<HttpResponseMessage>> answer) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) => answer(request);
    }
}
