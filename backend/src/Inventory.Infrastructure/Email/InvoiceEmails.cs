using System.Globalization;
using System.Net;
using System.Text;
using Inventory.Application.Abstractions;
using Inventory.Application.Billing;
using Inventory.Application.Notifications;
using Inventory.Domain.Messaging;
using Inventory.Infrastructure.Billing;
using Inventory.Infrastructure.Notifications;
using Inventory.Infrastructure.Persistence;
using Inventory.Infrastructure.Stock;
using Inventory.Shared.Results;
using Inventory.Shared;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Email;

/// <inheritdoc cref="IInvoiceEmailService"/>
/// <remarks>Only bills of warehouses the user works in; the address defaults to the customer's e-mail.</remarks>
internal sealed class InvoiceEmailService(
    InventoryDbContext db,
    WarehouseAccess warehouses,
    EmailSettingsStore emailSettings,
    NotificationSettingsStore notificationSettings,
    IAuditTrail audit,
    ITenantContext context,
    IClock clock) : IInvoiceEmailService
{
    public async Task<Result<EmailStatusView>> QueueAsync(Guid invoiceId, EmailInvoiceRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var invoice = await FindAsync(invoiceId, cancellationToken).ConfigureAwait(false);
        if (invoice is null)
        {
            return Error.NotFound("Invoice");
        }

        if (!(await emailSettings.GetStoredAsync(cancellationToken).ConfigureAwait(false)).Configured)
        {
            return Error.Rule("email_not_configured", "E-mail is not set up. The owner can add the shop's mailbox in Business Settings → E-mail.");
        }

        var to = string.IsNullOrWhiteSpace(request.To) ? invoice.CustomerEmail : request.To.Trim().ToLowerInvariant();
        if (!EmailAddresses.IsValid(to))
        {
            return FieldErrors.For("to", invoice.CustomerEmail is null && string.IsNullOrWhiteSpace(request.To) ? "This customer has no e-mail address. Enter one." : "Enter a valid e-mail address.");
        }

        var email = Queue(invoice.Id, to!, invoice.CustomerName);
        audit.Record(AuditActions.EmailQueued, "sales_invoice", invoice.Id, newValues: new { email.Kind, email.ToAddress, invoice.InvoiceNo });
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return View(email);
    }

    public async Task<Result<IReadOnlyList<EmailStatusView>>> ListAsync(Guid invoiceId, CancellationToken cancellationToken)
    {
        if (await FindAsync(invoiceId, cancellationToken).ConfigureAwait(false) is null)
        {
            return Error.NotFound("Invoice");
        }

        var rows = await db.OutboundEmails.AsNoTracking()
            .Where(e => e.EntityType == BillingReferences.Invoice && e.EntityId == invoiceId)
            .OrderByDescending(e => e.CreatedAt)
            .Take(20)
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        return rows.Select(View).ToList();
    }

    /// <summary>
    /// Called while a bill is saved: queues its e-mail, in the bill's transaction, when the business e-mails bills
    /// automatically, its mailbox is set up and the customer has a valid address. Saved by the caller.
    /// </summary>
    public async Task QueueAutomaticAsync(Guid invoiceId, string? customerEmail, string? customerName, CancellationToken ct)
    {
        if (!EmailAddresses.IsValid(customerEmail)
            || !(await notificationSettings.GetAsync(ct).ConfigureAwait(false)).EmailBillsAutomatically
            || !(await emailSettings.GetStoredAsync(ct).ConfigureAwait(false)).Configured)
        {
            return;
        }

        Queue(invoiceId, customerEmail!.ToLowerInvariant(), customerName);
    }

    public static EmailStatusView View(OutboundEmail e) => new(e.Id, e.Kind, e.ToAddress, e.Status, e.Attempts, e.LastError, e.CreatedAt, e.SentAt);

    private OutboundEmail Queue(Guid invoiceId, string to, string? name)
    {
        var email = OutboundEmail.Create(OutboundEmail.InvoiceKind, to, name, null, null, null, BillingReferences.Invoice, invoiceId, context.UserId, clock.UtcNow);
        db.OutboundEmails.Add(email);
        return email;
    }

    private async Task<InvoiceTarget?> FindAsync(Guid invoiceId, CancellationToken ct)
    {
        var scope = await warehouses.ScopeAsync(null, ct).ConfigureAwait(false) ?? [];
        return await db.SalesInvoices.AsNoTracking()
            .Where(i => i.Id == invoiceId && scope.Contains(i.WarehouseId))
            .Select(i => new InvoiceTarget(
                i.Id, i.InvoiceNo, i.CustomerName,
                db.Customers.Where(c => c.Id == i.CustomerId).Select(c => c.Email).FirstOrDefault()))
            .FirstOrDefaultAsync(ct).ConfigureAwait(false);
    }

    private sealed record InvoiceTarget(Guid Id, string InvoiceNo, string? CustomerName, string? CustomerEmail);
}

/// <summary>The bill as an e-mail: a plain HTML table (works in every mail app) and a text version.</summary>
internal static class InvoiceEmailRenderer
{
    private static readonly CultureInfo India = CultureInfo.GetCultureInfo("en-IN");

    public static (string Subject, string Html, string Text) Render(InvoiceView v)
    {
        ArgumentNullException.ThrowIfNull(v);
        var title = v.InvoiceType == "bill_of_supply" ? "Bill of supply" : "Tax invoice";
        var cancelled = v.Status == "cancelled";
        var subject = $"{(cancelled ? "Cancelled: " : string.Empty)}Bill {v.InvoiceNo} from {v.Seller.Name} · {Money(v.GrandTotal)}";

        var html = new StringBuilder();
        html.Append("<div style=\"font-family:Arial,Helvetica,sans-serif;color:#1a1b23;max-width:640px\">");
        html.Append(CultureInfo.InvariantCulture, $"<h2 style=\"margin:0 0 4px\">{E(v.Seller.Name)}</h2>");
        var sellerLine = string.Join(" · ", new[] { v.Seller.Address, v.Seller.Phone, v.Seller.Gstin is null ? null : $"GSTIN {v.Seller.Gstin}" }.Where(s => !string.IsNullOrWhiteSpace(s)));
        if (sellerLine.Length > 0)
        {
            html.Append(CultureInfo.InvariantCulture, $"<p style=\"margin:0 0 12px;color:#434655;font-size:13px\">{E(sellerLine)}</p>");
        }

        html.Append(CultureInfo.InvariantCulture, $"<p style=\"margin:0 0 4px\"><strong>{E(title)} {E(v.InvoiceNo)}</strong> · {v.InvoiceDate.ToString("dd MMM yyyy", CultureInfo.InvariantCulture)}</p>");
        if (cancelled)
        {
            html.Append("<p style=\"margin:0 0 8px;color:#ba1a1a\"><strong>This bill has been cancelled.</strong></p>");
        }

        if (!string.IsNullOrWhiteSpace(v.CustomerName))
        {
            html.Append(CultureInfo.InvariantCulture, $"<p style=\"margin:0 0 12px\">Billed to {E(v.CustomerName)}{(v.CustomerGstin is null ? string.Empty : $" · GSTIN {E(v.CustomerGstin)}")}</p>");
        }

        html.Append("<table cellpadding=\"6\" cellspacing=\"0\" style=\"border-collapse:collapse;width:100%;font-size:13px\">");
        html.Append("<tr style=\"background:#f3f2fe;text-align:left\"><th>Item</th><th style=\"text-align:right\">Qty</th><th style=\"text-align:right\">Rate</th><th style=\"text-align:right\">GST</th><th style=\"text-align:right\">Amount</th></tr>");
        foreach (var line in v.Lines)
        {
            html.Append(CultureInfo.InvariantCulture,
                $"<tr style=\"border-top:1px solid #c4c5d7\"><td>{E(line.ProductName)}</td><td style=\"text-align:right\">{Qty(line.Quantity)} {E(line.UnitCode)}</td><td style=\"text-align:right\">{Money(line.UnitPrice)}</td><td style=\"text-align:right\">{line.GstRate.ToString("0.##", CultureInfo.InvariantCulture)}%</td><td style=\"text-align:right\">{Money(line.LineTotal)}</td></tr>");
        }

        html.Append("</table>");
        html.Append("<table cellpadding=\"4\" cellspacing=\"0\" style=\"margin-left:auto;margin-top:8px;font-size:13px\">");
        foreach (var (label, amount, strong) in Totals(v))
        {
            html.Append(CultureInfo.InvariantCulture,
                $"<tr><td style=\"text-align:right;color:#434655\">{E(label)}</td><td style=\"text-align:right\">{(strong ? $"<strong>{Money(amount)}</strong>" : Money(amount))}</td></tr>");
        }

        html.Append("</table>");
        html.Append("<p style=\"margin-top:16px;color:#434655;font-size:12px\">Thank you for shopping with us.</p></div>");

        var text = new StringBuilder();
        text.AppendLine(v.Seller.Name);
        text.AppendLine(CultureInfo.InvariantCulture, $"{title} {v.InvoiceNo} · {v.InvoiceDate.ToString("dd MMM yyyy", CultureInfo.InvariantCulture)}");
        if (cancelled)
        {
            text.AppendLine("This bill has been cancelled.");
        }

        text.AppendLine();
        foreach (var line in v.Lines)
        {
            text.AppendLine(CultureInfo.InvariantCulture, $"{line.ProductName}: {Qty(line.Quantity)} {line.UnitCode} × {Money(line.UnitPrice)} = {Money(line.LineTotal)}");
        }

        text.AppendLine();
        foreach (var (label, amount, _) in Totals(v))
        {
            text.AppendLine(CultureInfo.InvariantCulture, $"{label}: {Money(amount)}");
        }

        return (subject, html.ToString(), text.ToString());
    }

    private static IEnumerable<(string Label, decimal Amount, bool Strong)> Totals(InvoiceView v)
    {
        if (v.ItemDiscountTotal + v.InvoiceDiscount > 0)
        {
            yield return ("Discount", -(v.ItemDiscountTotal + v.InvoiceDiscount), false);
        }

        yield return ("Taxable value", v.TaxableAmount, false);
        if (v.CgstAmount > 0)
        {
            yield return ("CGST", v.CgstAmount, false);
            yield return ("SGST", v.SgstAmount, false);
        }

        if (v.IgstAmount > 0)
        {
            yield return ("IGST", v.IgstAmount, false);
        }

        if (v.RoundOff != 0)
        {
            yield return ("Round off", v.RoundOff, false);
        }

        yield return ("Total", v.GrandTotal, true);
        yield return ("Paid", v.AmountPaid, false);
        if (v.AmountDue > 0)
        {
            yield return ("Balance due", v.AmountDue, true);
        }
    }

    internal static string Money(decimal amount) => "₹" + amount.ToString("#,##,##0.00", India);

    private static string Qty(decimal quantity) => quantity.ToString("0.###", CultureInfo.InvariantCulture);

    private static string E(string? value) => WebUtility.HtmlEncode(value ?? string.Empty);
}
