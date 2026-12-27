using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Inventory.Infrastructure.Email;
using Inventory.Infrastructure.Notifications;
using Inventory.IntegrationTests.Support;
using Microsoft.Extensions.DependencyInjection;
using static Inventory.IntegrationTests.Support.Api;

namespace Inventory.IntegrationTests;

/// <summary>
/// Phase 7 notifications: who gets a bill notification (by permission and branch, never another business), the bell's
/// own-rows rule, feature and settings switches, low-stock alerts without repeats, bill e-mails through the outbox,
/// and the once-a-day summary.
/// </summary>
public class NotificationsTests(PostgresApi api)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private sealed record Shop(TestTenant Tenant, HttpClient Owner, Guid WarehouseId, Guid BranchId, Guid PcsUnit, Guid CashMethod) : IDisposable
    {
        public void Dispose() => Owner.Dispose();
    }

    private async Task<Shop> ShopAsync()
    {
        var tenant = await CreateTenantAsync(api);
        var owner = api.ClientWith(tenant.AdminToken);
        var setup = await ReadAsync(await owner.GetAsync(U("/api/v1/sales/billing/setup"), Ct));
        var warehouse = setup.GetProperty("warehouses").EnumerateArray().First();
        var cash = setup.GetProperty("paymentMethods").EnumerateArray().First(m => m.GetProperty("code").GetString() == "CASH").GetProperty("id").GetGuid();
        var units = await CatalogTests.UnitsAsync(owner);
        return new Shop(tenant, owner, warehouse.GetProperty("id").GetGuid(), warehouse.GetProperty("branchId").GetGuid(), units["PCS"], cash);
    }

    private static async Task<Guid> ProductAsync(Shop shop, string name, decimal stock = 10m, decimal? minStock = null)
    {
        var product = await ReadAsync(await shop.Owner.PostAsJsonAsync(U("/api/v1/products"), new
        {
            name, baseUnitId = shop.PcsUnit, purchasePrice = 80m, sellingPrice = 100m, gstRate = 0m, priceIncludesTax = true, minStockLevel = minStock,
        }, Ct), HttpStatusCode.Created);
        var id = product.GetProperty("id").GetGuid();
        await ReadAsync(await shop.Owner.PostAsJsonAsync(U("/api/v1/inventory/adjustments"), new
        {
            type = "opening", warehouseId = shop.WarehouseId, reason = "Opening", requestId = Guid.NewGuid(),
            lines = new[] { new { productId = id, quantity = stock, unitCost = 80m } },
        }, Ct), HttpStatusCode.Created);
        return id;
    }

    private static async Task<JsonElement> SellAsync(HttpClient client, Shop shop, Guid productId, decimal quantity, decimal? paid = null) =>
        await ReadAsync(await client.PostAsJsonAsync(U("/api/v1/sales/invoices"), new
        {
            clientTransactionId = Guid.NewGuid(),
            warehouseId = shop.WarehouseId,
            lines = new[] { new { productId, quantity } },
            payments = new[] { new { paymentMethodId = shop.CashMethod, amount = paid ?? quantity * 100m } },
        }, Ct), HttpStatusCode.Created);

    private static async Task<List<JsonElement>> NotificationsAsync(HttpClient client, string? type = null)
    {
        var page = await ReadAsync(await client.GetAsync(U("/api/v1/notifications?pageSize=100"), Ct));
        return [.. page.GetProperty("items").EnumerateArray().Where(n => type is null || n.GetProperty("type").GetString() == type)];
    }

    private static async Task<int> UnreadAsync(HttpClient client) =>
        (await ReadAsync(await client.GetAsync(U("/api/v1/notifications/unread-count"), Ct))).GetProperty("count").GetInt32();

    [Fact]
    public async Task A_new_bill_reaches_supervisors_of_its_branch_and_nobody_in_another_business()
    {
        using var shop = await ShopAsync();
        var product = await ProductAsync(shop, "Tea 250g");
        var (_, managerToken) = await CreateUserAsync(api, shop.Tenant, "MANAGER");
        var (_, accountantToken) = await CreateUserAsync(api, shop.Tenant, [shop.BranchId], "ACCOUNTANT");
        var (otherBranchId, otherBranchToken) = await CreateUserAsync(api, shop.Tenant, [], "ACCOUNTANT");
        await DenyAsync(api, shop.Tenant, otherBranchId, "inventory.all_branches");
        var (_, cashierToken) = await CreateUserAsync(api, shop.Tenant, [shop.BranchId], "BILLING_OPERATOR");
        using var manager = api.ClientWith(managerToken);
        using var accountant = api.ClientWith(accountantToken);
        using var otherBranch = api.ClientWith(otherBranchToken);
        using var cashier = api.ClientWith(cashierToken);
        var other = await CreateTenantAsync(api);
        using var otherOwner = api.ClientWith(other.AdminToken);

        var bill = await SellAsync(cashier, shop, product, 2);
        var number = bill.GetProperty("invoiceNo").GetString()!;

        foreach (var client in new[] { shop.Owner, manager, accountant })
        {
            var seen = (await NotificationsAsync(client, "new_bill")).ShouldHaveSingleItem();
            seen.GetProperty("title").GetString()!.ShouldContain(number);
            seen.GetProperty("entityId").GetGuid().ShouldBe(bill.GetProperty("id").GetGuid());
            seen.GetProperty("readAt").ValueKind.ShouldBe(JsonValueKind.Null);
        }

        // The cashier made it (and sees only their own sales), the other accountant works in no branch, the other business never hears.
        (await NotificationsAsync(cashier, "new_bill")).ShouldBeEmpty();
        (await NotificationsAsync(otherBranch, "new_bill")).ShouldBeEmpty();
        (await NotificationsAsync(otherOwner)).ShouldBeEmpty();
    }

    [Fact]
    public async Task Users_read_and_clear_only_their_own_notifications()
    {
        using var shop = await ShopAsync();
        var product = await ProductAsync(shop, "Rice 1kg");
        var (_, managerToken) = await CreateUserAsync(api, shop.Tenant, "MANAGER");
        using var manager = api.ClientWith(managerToken);
        var (_, cashierToken) = await CreateUserAsync(api, shop.Tenant, [shop.BranchId], "BILLING_OPERATOR");
        using var cashier = api.ClientWith(cashierToken);
        await SellAsync(cashier, shop, product, 1);
        await SellAsync(cashier, shop, product, 1);

        (await UnreadAsync(shop.Owner)).ShouldBe(2);
        var managers = await NotificationsAsync(manager);
        var managersFirst = managers[0].GetProperty("id").GetGuid();

        // The owner cannot touch the manager's row: it is not there for them.
        await shop.Owner.PostAsync(U($"/api/v1/notifications/{managersFirst}/read"), null, Ct).ShouldFailAsync(HttpStatusCode.NotFound, "not_found");
        (await UnreadAsync(manager)).ShouldBe(2);

        await ReadAsync(await manager.PostAsync(U($"/api/v1/notifications/{managersFirst}/read"), null, Ct));
        (await UnreadAsync(manager)).ShouldBe(1);
        (await UnreadAsync(shop.Owner)).ShouldBe(2);

        await ReadAsync(await shop.Owner.PostAsync(U("/api/v1/notifications/read-all"), null, Ct));
        (await UnreadAsync(shop.Owner)).ShouldBe(0);
        (await UnreadAsync(manager)).ShouldBe(1);
        (await NotificationsAsync(shop.Owner)).Count.ShouldBe(2, "reading keeps the history");
    }

    [Fact]
    public async Task Switched_off_notifications_send_nothing_and_keep_the_history()
    {
        using var shop = await ShopAsync();
        var product = await ProductAsync(shop, "Sugar 1kg");
        var (_, cashierToken) = await CreateUserAsync(api, shop.Tenant, [shop.BranchId], "BILLING_OPERATOR");
        using var cashier = api.ClientWith(cashierToken);
        await SellAsync(cashier, shop, product, 1);

        // The business turns new-bill notifications off.
        var settings = await ReadAsync(await shop.Owner.GetAsync(U("/api/v1/notifications/settings"), Ct));
        settings.GetProperty("newBill").GetBoolean().ShouldBeTrue();
        await ReadAsync(await shop.Owner.PutAsJsonAsync(U("/api/v1/notifications/settings"), new
        {
            newBill = false, billCancelled = true, paymentReceived = true, lowStock = true, dailySummary = true, dailySummaryTime = "21:00", emailBillsAutomatically = false,
        }, Ct));
        await SellAsync(cashier, shop, product, 1);
        (await NotificationsAsync(shop.Owner, "new_bill")).Count.ShouldBe(1);

        await shop.Owner.PutAsJsonAsync(U("/api/v1/notifications/settings"), new { newBill = true, dailySummaryTime = "9pm" }, Ct)
            .ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");

        // The platform turns the feature off: the bell is closed, no rows are added, and nothing is deleted.
        await ReadAsync(await shop.Owner.PutAsJsonAsync(U("/api/v1/notifications/settings"), new
        {
            newBill = true, billCancelled = true, paymentReceived = true, lowStock = true, dailySummary = true, dailySummaryTime = "21:00", emailBillsAutomatically = false,
        }, Ct));
        await SetFeatureAsync(api, shop.Tenant.Id, "NOTIFICATIONS", false);
        await SellAsync(cashier, shop, product, 1);
        (await shop.Owner.GetAsync(U("/api/v1/notifications"), Ct)).StatusCode.ShouldBe(HttpStatusCode.Forbidden);

        await SetFeatureAsync(api, shop.Tenant.Id, "NOTIFICATIONS", true);
        (await NotificationsAsync(shop.Owner, "new_bill")).Count.ShouldBe(1);
    }

    [Fact]
    public async Task Stock_alerts_fire_once_when_a_product_crosses_its_minimum_and_again_when_it_runs_out()
    {
        using var shop = await ShopAsync();
        var product = await ProductAsync(shop, "Biscuits", stock: 10, minStock: 5);
        var (_, storeToken) = await CreateUserAsync(api, shop.Tenant, [shop.BranchId], "INVENTORY_MANAGER");
        using var store = api.ClientWith(storeToken);

        await SellAsync(shop.Owner, shop, product, 4); // 6 left: still above the minimum
        (await NotificationsAsync(store, "low_stock")).ShouldBeEmpty();

        await SellAsync(shop.Owner, shop, product, 2); // 4 left: crosses the minimum
        await SellAsync(shop.Owner, shop, product, 1); // 3 left: already low, no repeat
        var low = (await NotificationsAsync(store, "low_stock")).ShouldHaveSingleItem();
        low.GetProperty("title").GetString().ShouldBe("Low stock: Biscuits");
        low.GetProperty("body").GetString()!.ShouldContain("4 PCS left");
        low.GetProperty("severity").GetString().ShouldBe("warning");

        await SellAsync(shop.Owner, shop, product, 3); // 0 left
        var empty = (await NotificationsAsync(store, "out_of_stock")).ShouldHaveSingleItem();
        empty.GetProperty("severity").GetString().ShouldBe("critical");
        (await NotificationsAsync(shop.Owner, "out_of_stock")).ShouldHaveSingleItem("the owner made the sale but still hears about stock");
    }

    [Fact]
    public async Task A_bill_is_emailed_through_the_business_mailbox_and_the_password_never_comes_back()
    {
        using var shop = await ShopAsync();
        var product = await ProductAsync(shop, "Coffee 200g");
        var bill = await SellAsync(shop.Owner, shop, product, 2);
        var invoiceId = bill.GetProperty("id").GetGuid();

        await shop.Owner.PostAsJsonAsync(U($"/api/v1/sales/invoices/{invoiceId}/email"), new { to = "buyer@example.com" }, Ct)
            .ShouldFailAsync(HttpStatusCode.UnprocessableEntity, "email_not_configured");

        var saved = await ReadAsync(await shop.Owner.PutAsJsonAsync(U("/api/v1/settings/email"), new
        {
            host = "smtp.example.com", port = 587, security = "starttls", userName = "bills@example.com", password = "app-password-1",
            fromAddress = "bills@example.com", fromName = "Test Shop",
        }, Ct));
        saved.GetProperty("configured").GetBoolean().ShouldBeTrue();
        saved.GetProperty("hasPassword").GetBoolean().ShouldBeTrue();
        var raw = await (await shop.Owner.GetAsync(U("/api/v1/settings/email"), Ct)).Content.ReadAsStringAsync(Ct);
        raw.ShouldNotContain("app-password-1");
        raw.ShouldNotContain("\"password\"");

        await shop.Owner.PostAsJsonAsync(U($"/api/v1/sales/invoices/{invoiceId}/email"), new { to = "not-an-address" }, Ct)
            .ShouldFailAsync(HttpStatusCode.BadRequest, "validation_failed");
        var queued = await ReadAsync(await shop.Owner.PostAsJsonAsync(U($"/api/v1/sales/invoices/{invoiceId}/email"), new { to = "buyer@example.com" }, Ct));
        queued.GetProperty("status").GetString().ShouldBe("pending");

        var worker = api.Services.GetRequiredService<EmailOutboxWorker>();
        await worker.RunOnceAsync(Ct);

        var emails = await ReadAsync(await shop.Owner.GetAsync(U($"/api/v1/sales/invoices/{invoiceId}/emails"), Ct));
        var sent = emails.EnumerateArray().ShouldHaveSingleItem();
        sent.GetProperty("status").GetString().ShouldBe("sent");
        var file = Path.Combine(api.MailPickupDirectory, $"{sent.GetProperty("id").GetGuid():N}.eml");
        File.Exists(file).ShouldBeTrue();
        var message = await File.ReadAllTextAsync(file, Ct);
        message.ShouldContain("buyer@example.com");
        message.ShouldContain(bill.GetProperty("invoiceNo").GetString()!);

        // Another business cannot see or send this bill.
        var other = await CreateTenantAsync(api);
        using var otherOwner = api.ClientWith(other.AdminToken);
        await otherOwner.GetAsync(U($"/api/v1/sales/invoices/{invoiceId}/emails"), Ct).ShouldFailAsync(HttpStatusCode.NotFound, "not_found");
    }

    [Fact]
    public async Task The_daily_summary_goes_to_owners_and_managers_once_a_day()
    {
        using var shop = await ShopAsync();
        var product = await ProductAsync(shop, "Soap");
        var (_, managerToken) = await CreateUserAsync(api, shop.Tenant, "MANAGER");
        using var manager = api.ClientWith(managerToken);
        var (_, accountantToken) = await CreateUserAsync(api, shop.Tenant, [shop.BranchId], "ACCOUNTANT");
        using var accountant = api.ClientWith(accountantToken);
        await SellAsync(shop.Owner, shop, product, 3);
        await ReadAsync(await shop.Owner.PutAsJsonAsync(U("/api/v1/notifications/settings"), new
        {
            newBill = true, billCancelled = true, paymentReceived = true, lowStock = true, dailySummary = true, dailySummaryTime = "00:00", emailBillsAutomatically = false,
        }, Ct));

        var job = api.Services.GetRequiredService<DailySummaryJob>();
        await job.RunOnceAsync(Ct);
        await job.RunOnceAsync(Ct);

        var summary = (await NotificationsAsync(shop.Owner, "daily_summary")).ShouldHaveSingleItem();
        summary.GetProperty("body").GetString()!.ShouldContain("1 bill");
        (await NotificationsAsync(manager, "daily_summary")).ShouldHaveSingleItem();
        (await NotificationsAsync(accountant, "daily_summary")).ShouldBeEmpty("branch staff get no business-wide summary");
    }
}
