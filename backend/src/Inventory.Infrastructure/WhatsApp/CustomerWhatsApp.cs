using Inventory.Application.Abstractions;
using Inventory.Application.Notifications;
using Inventory.Domain.Billing;
using Inventory.Domain.Messaging;
using Inventory.Infrastructure.Billing;
using Inventory.Infrastructure.Email;
using Inventory.Infrastructure.Notifications;
using Inventory.Infrastructure.Persistence;
using Inventory.Infrastructure.Stock;
using Inventory.Shared;
using Inventory.Shared.Results;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.WhatsApp;

/// <inheritdoc cref="ICustomerWhatsAppService"/>
/// <remarks>
/// Bills and receipts are also queued by themselves, in the sale's or payment's transaction, when the business has
/// connected WhatsApp, kept automatic sending on, and the customer's number is an Indian mobile number. Only bills of
/// warehouses the user works in.
/// </remarks>
internal sealed class CustomerWhatsAppService(
    InventoryDbContext db,
    WarehouseAccess warehouses,
    WhatsAppSettingsStore whatsApp,
    EmailSettingsStore email,
    NotificationSettingsStore notificationSettings,
    IAuditTrail audit,
    ITenantContext context,
    IClock clock) : ICustomerWhatsAppService
{
    public async Task<MessagingStatus> StatusAsync(CancellationToken cancellationToken)
    {
        var w = await whatsApp.GetStoredAsync(cancellationToken).ConfigureAwait(false);
        var settings = await notificationSettings.GetAsync(cancellationToken).ConfigureAwait(false);
        var mail = (await email.GetStoredAsync(cancellationToken).ConfigureAwait(false)).Configured;
        return new MessagingStatus(
            w.Configured,
            w.Configured && settings.WhatsAppBillsAutomatically,
            w.Configured && w.ReceiptTemplate is not null && settings.WhatsAppReceiptsAutomatically,
            w.Configured && w.ReminderTemplate is not null,
            mail,
            mail && settings.EmailBillsAutomatically);
    }

    public async Task<Result<WhatsAppStatusView>> SendInvoiceAsync(Guid invoiceId, SendWhatsAppRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var scope = await warehouses.ScopeAsync(null, cancellationToken).ConfigureAwait(false) ?? [];
        var invoice = await db.SalesInvoices.AsNoTracking()
            .Where(i => i.Id == invoiceId && scope.Contains(i.WarehouseId))
            .Select(i => new { i.Id, i.InvoiceNo, i.CustomerName, i.CustomerPhone, i.GrandTotal, i.AmountDue, i.Status })
            .FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        if (invoice is null)
        {
            return Error.NotFound("Invoice");
        }

        var stored = await whatsApp.GetStoredAsync(cancellationToken).ConfigureAwait(false);
        if (!stored.Configured)
        {
            return NotConnected();
        }

        if (invoice.Status == InvoiceStatus.Cancelled)
        {
            return Error.Rule("invoice_cancelled", "This bill is cancelled, so it is not sent.");
        }

        var to = WhatsAppText.Mobile(string.IsNullOrWhiteSpace(request.To) ? invoice.CustomerPhone : request.To);
        if (to is null)
        {
            return FieldErrors.For("to", string.IsNullOrWhiteSpace(request.To) && invoice.CustomerPhone is null
                ? "This bill has no mobile number. Enter the customer's WhatsApp number."
                : "Enter an Indian mobile number that has WhatsApp.");
        }

        var message = await BillAsync(stored, invoice.Id, invoice.InvoiceNo, invoice.CustomerName, to, invoice.GrandTotal, invoice.AmountDue, cancellationToken).ConfigureAwait(false);
        audit.Record(AuditActions.WhatsAppQueued, BillingReferences.Invoice, invoice.Id, newValues: new { message.Kind, message.ToNumber, invoice.InvoiceNo });
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return View(message);
    }

    public async Task<Result<IReadOnlyList<WhatsAppStatusView>>> ListInvoiceAsync(Guid invoiceId, CancellationToken cancellationToken)
    {
        var scope = await warehouses.ScopeAsync(null, cancellationToken).ConfigureAwait(false) ?? [];
        if (!await db.SalesInvoices.AnyAsync(i => i.Id == invoiceId && scope.Contains(i.WarehouseId), cancellationToken).ConfigureAwait(false))
        {
            return Error.NotFound("Invoice");
        }

        var rows = await db.OutboundWhatsApp.AsNoTracking()
            .Where(m => m.EntityType == BillingReferences.Invoice && m.EntityId == invoiceId)
            .OrderByDescending(m => m.CreatedAt)
            .Take(20)
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        return rows.Select(View).ToList();
    }

    public async Task<Result<WhatsAppStatusView>> SendDueReminderAsync(Guid customerId, SendWhatsAppRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var customer = await db.Customers.AsNoTracking().Where(c => c.Id == customerId)
            .Select(c => new { c.Id, c.Name, c.Phone, c.CurrentBalance })
            .FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        if (customer is null)
        {
            return Error.NotFound("Customer");
        }

        var stored = await whatsApp.GetStoredAsync(cancellationToken).ConfigureAwait(false);
        if (!stored.Configured)
        {
            return NotConnected();
        }

        if (stored.ReminderTemplate is null)
        {
            return Error.Rule("whatsapp_template_missing", "Add your approved reminder template in Business Settings → WhatsApp to send reminders.");
        }

        if (customer.CurrentBalance <= 0)
        {
            return Error.Rule("nothing_due", $"{customer.Name} owes nothing.");
        }

        var to = WhatsAppText.Mobile(string.IsNullOrWhiteSpace(request.To) ? customer.Phone : request.To);
        if (to is null)
        {
            return FieldErrors.For("to", "Enter the customer's WhatsApp number (an Indian mobile number).");
        }

        var business = await BusinessNameAsync(cancellationToken).ConfigureAwait(false);
        var message = Queue(stored, OutboundWhatsApp.ReminderKind, stored.ReminderTemplate, to, customer.Name,
            [WhatsAppText.Value(customer.Name, 60), WhatsAppText.Value(business, 60), InvoiceEmailRenderer.Money(customer.CurrentBalance)], "customer", customer.Id);
        audit.Record(AuditActions.WhatsAppQueued, "customer", customer.Id, newValues: new { message.Kind, message.ToNumber, customer.CurrentBalance });
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return View(message);
    }

    /// <summary>
    /// While a bill is saved: queues it on WhatsApp when the business sends bills by itself and the number is a mobile.
    /// Added to the bill's unit of work; the caller saves.
    /// </summary>
    public async Task QueueBillAutomaticAsync(Guid invoiceId, string invoiceNo, string? customerName, string? phone, decimal total, decimal due, CancellationToken ct)
    {
        var to = WhatsAppText.Mobile(phone);
        if (to is null || !(await notificationSettings.GetAsync(ct).ConfigureAwait(false)).WhatsAppBillsAutomatically)
        {
            return;
        }

        var stored = await whatsApp.GetStoredAsync(ct).ConfigureAwait(false);
        if (stored.Configured)
        {
            await BillAsync(stored, invoiceId, invoiceNo, customerName, to, total, due, ct).ConfigureAwait(false);
        }
    }

    /// <summary>While a payment is saved: queues the receipt when a receipt template is set and receipts go out by themselves.</summary>
    public async Task QueueReceiptAutomaticAsync(Guid paymentId, string receiptNo, string customerName, string? phone, decimal amount, decimal balanceAfter, CancellationToken ct)
    {
        var to = WhatsAppText.Mobile(phone);
        if (to is null || !(await notificationSettings.GetAsync(ct).ConfigureAwait(false)).WhatsAppReceiptsAutomatically)
        {
            return;
        }

        var stored = await whatsApp.GetStoredAsync(ct).ConfigureAwait(false);
        if (!stored.Configured || stored.ReceiptTemplate is null)
        {
            return;
        }

        var business = await BusinessNameAsync(ct).ConfigureAwait(false);
        Queue(stored, OutboundWhatsApp.ReceiptKind, stored.ReceiptTemplate, to, customerName,
            [WhatsAppText.Value(customerName, 60), WhatsAppText.Value(business, 60), InvoiceEmailRenderer.Money(amount), WhatsAppText.Value(receiptNo, 40),
                InvoiceEmailRenderer.Money(Math.Max(0, balanceAfter))],
            BillingReferences.Payment, paymentId);
    }

    public static WhatsAppStatusView View(OutboundWhatsApp m) => new(m.Id, m.Kind, m.ToNumber, m.Status, m.Attempts, m.LastError, m.CreatedAt, m.SentAt);

    private async Task<OutboundWhatsApp> BillAsync(
        StoredWhatsAppSettings stored, Guid invoiceId, string invoiceNo, string? customerName, string to, decimal total, decimal due, CancellationToken ct)
    {
        var business = await BusinessNameAsync(ct).ConfigureAwait(false);
        return Queue(stored, OutboundWhatsApp.InvoiceKind, stored.BillTemplate!, to, customerName,
            [WhatsAppText.Value(customerName ?? "Customer", 60), WhatsAppText.Value(business, 60), WhatsAppText.Value(invoiceNo, 40),
                InvoiceEmailRenderer.Money(total), InvoiceEmailRenderer.Money(due)],
            BillingReferences.Invoice, invoiceId);
    }

    private OutboundWhatsApp Queue(
        StoredWhatsAppSettings stored, string kind, string template, string to, string? name, IReadOnlyList<string> parameters, string entityType, Guid entityId)
    {
        var message = OutboundWhatsApp.Create(kind, to, name, template, stored.LanguageCode, parameters, entityType, entityId, context.UserId, clock.UtcNow);
        db.OutboundWhatsApp.Add(message);
        return message;
    }

    private async Task<string> BusinessNameAsync(CancellationToken ct)
    {
        var tenantId = context.TenantId;
        return await db.TenantSet.AsNoTracking().Where(t => t.Id == tenantId).Select(t => t.DisplayName).FirstOrDefaultAsync(ct).ConfigureAwait(false) ?? "our shop";
    }

    private static Error NotConnected() =>
        Error.Rule("whatsapp_not_configured", "WhatsApp is not connected. The owner can connect the shop's WhatsApp Business number in Business Settings → WhatsApp.");
}
