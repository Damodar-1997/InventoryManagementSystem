using Inventory.Application.Abstractions;
using Inventory.Application.Billing;
using Inventory.Application.Features;
using Inventory.Application.Notifications;
using Inventory.Domain.Authorization;
using Inventory.Domain.Billing;
using Inventory.Domain.Documents;
using Inventory.Domain.Features;
using Inventory.Domain.Messaging;
using Inventory.Infrastructure.Email;
using Inventory.Infrastructure.Persistence;
using Inventory.Infrastructure.Stock;
using Inventory.Infrastructure.WhatsApp;
using Inventory.Shared;
using Inventory.Shared.Paging;
using Inventory.Shared.Results;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Billing;

/// <summary>
/// Money received from customers after the sale (docs/design/04 §3.4): applied to one invoice, or to the oldest unpaid
/// invoices first; anything left over (or all of it, when nothing is due) is an advance the customer can use later.
/// </summary>
internal sealed class PaymentService(
    InventoryDbContext db,
    IFeatureGate features,
    DocumentNumbers numbers,
    TenantTime time,
    BillingLocks locks,
    MoneyBook money,
    INotificationPublisher publisher,
    CustomerWhatsAppService customerWhatsApp,
    IAuditTrail audit,
    ITenantContext context,
    IClock clock) : IPaymentService
{
    public async Task<Result<PaymentCollected>> CollectAsync(CollectPaymentRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var on = await features.EnsureAsync(FeatureCodes.Customers, cancellationToken).ConfigureAwait(false);
        if (on.IsFailure)
        {
            return on.Error!;
        }

        if (request.ClientTransactionId is not { } clientTxnId || clientTxnId == Guid.Empty)
        {
            return FieldErrors.For("clientTransactionId", "The screen must send a transaction id.");
        }

        if (await FindAsync(clientTxnId, cancellationToken).ConfigureAwait(false) is { } existing)
        {
            var balance = await db.Customers.AsNoTracking().Where(c => c.Id == existing.CustomerId).Select(c => c.CurrentBalance).FirstAsync(cancellationToken).ConfigureAwait(false);
            return new PaymentCollected(existing, Created: false, balance);
        }

        var errors = new FieldErrors();
        var customer = request.CustomerId is { } cid
            ? await db.Customers.AsNoTracking().FirstOrDefaultAsync(c => c.Id == cid, cancellationToken).ConfigureAwait(false)
            : null;
        errors.AddIf(customer is null, "customerId", "Choose the customer who paid.");
        var method = request.PaymentMethodId is { } mid
            ? await db.PaymentMethods.AsNoTracking().FirstOrDefaultAsync(m => m.Id == mid && m.IsActive && m.DefaultAccountId != null, cancellationToken).ConfigureAwait(false)
            : null;
        errors.AddIf(method is null, "paymentMethodId", "Choose how the customer paid.");
        var amount = request.Amount ?? 0;
        errors.AddIf(amount <= 0 || amount > Customer.MaxAmount || decimal.Round(amount, 2) != amount, "amount", "Enter an amount above zero, with at most 2 decimals.");
        var reference = string.IsNullOrWhiteSpace(request.Reference) ? null : request.Reference.Trim();
        errors.AddIf(method?.RequiresReference == true && reference is null, "reference", "Enter the reference number.");
        errors.AddIf(reference?.Length > SalesPayment.ReferenceMaxLength, "reference", $"Use at most {SalesPayment.ReferenceMaxLength} characters.");
        if (!errors.IsEmpty)
        {
            return errors.ToError();
        }

        var branchId = await BranchAsync(request.InvoiceId, cancellationToken).ConfigureAwait(false);
        if (branchId is null)
        {
            return request.InvoiceId is null ? FieldErrors.For("customerId", "You are not assigned to any branch.") : Error.NotFound("The invoice");
        }

        var today = await time.TodayAsync(cancellationToken).ConfigureAwait(false);
        Guid paymentId;
        var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        await using (transaction.ConfigureAwait(false))
        {
            var now = clock.UtcNow;
            var locked = (await locks.CustomerAsync(customer!.Id, cancellationToken).ConfigureAwait(false))!;
            var dueIds = await db.SalesInvoices.AsNoTracking()
                .Where(i => i.CustomerId == locked.Id && i.Status == InvoiceStatus.Posted && i.AmountDue > 0)
                .Where(i => request.InvoiceId == null || i.Id == request.InvoiceId)
                .Select(i => i.Id).ToArrayAsync(cancellationToken).ConfigureAwait(false);
            if (request.InvoiceId is not null && dueIds.Length == 0)
            {
                db.ChangeTracker.Clear();
                return Error.Rule(ErrorCodes.Overpayment, "This invoice is not this customer's, is cancelled or is already paid.");
            }

            var invoices = (await locks.InvoicesAsync(dueIds, cancellationToken).ConfigureAwait(false))
                .Where(i => i.Status == InvoiceStatus.Posted && i.AmountDue > 0)
                .OrderBy(i => i.InvoiceDate).ThenBy(i => i.CreatedAt).ToList();

            var receiptNo = await numbers.NextAsync(DocumentTypes.SalesReceipt, BillingReferences.ReceiptNumberCode, today, cancellationToken).ConfigureAwait(false);
            var payment = SalesPayment.Create(receiptNo, branchId.Value, locked.Id, invoices.Count > 0 ? PaymentKind.Receipt : PaymentKind.Advance, amount, method!, reference,
                clientTxnId, null, context.UserId, now);
            db.SalesPayments.Add(payment);
            foreach (var invoice in invoices)
            {
                var use = Math.Min(invoice.AmountDue, payment.UnallocatedAmount);
                if (use <= 0)
                {
                    break;
                }

                db.SalesPaymentAllocations.Add(payment.Allocate(invoice.Id, use, now));
                invoice.SetPaid(invoice.AmountPaid + use);
            }

            db.PartyLedger.Add(PartyLedgerEntry.ForCustomer(locked, LedgerEntryTypes.Receipt, 0, amount, BillingReferences.Payment, payment.Id, receiptNo,
                payment.PaymentKind == PaymentKind.Advance ? $"Advance by {method!.Name}" : $"Received by {method!.Name}", context.UserId, now));
            money.Record(payment.AccountId, true, amount, PaymentTransaction.SaleReceipt, method.Id, BillingReferences.Payment, payment.Id, receiptNo);
            await money.ApplyAsync(cancellationToken).ConfigureAwait(false);
            await customerWhatsApp.QueueReceiptAutomaticAsync(payment.Id, receiptNo, locked.Name, locked.Phone, amount, locked.CurrentBalance, cancellationToken).ConfigureAwait(false);
            await publisher.PublishAsync(new NotificationMessage(
                NotificationTypes.PaymentReceived, NotificationSeverities.Info,
                $"Payment received · {InvoiceEmailRenderer.Money(amount)}",
                $"{locked.Name} paid by {method.Name} · receipt {receiptNo}",
                payment.BranchId, BillingReferences.Payment, payment.Id, [PermissionCodes.SalesView, PermissionCodes.ReportsAllUsers], SkipActor: true), cancellationToken).ConfigureAwait(false);
            audit.Record(AuditActions.PaymentReceived, "sales_payment", payment.Id, newValues: new
            {
                payment.ReceiptNo,
                payment.CustomerId,
                payment.Amount,
                Method = method.Code,
                Applied = payment.Amount - payment.UnallocatedAmount,
            });

            try
            {
                await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
                await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
            }
            catch (DbUpdateException ex) when (ex.IsUniqueViolation("ux_sales_payments_client_txn"))
            {
                db.ChangeTracker.Clear();
                await transaction.RollbackAsync(cancellationToken).ConfigureAwait(false);
                var other = await FindAsync(clientTxnId, cancellationToken).ConfigureAwait(false)
                    ?? throw new InvalidOperationException("Duplicate payment without a receipt.", ex);
                return new PaymentCollected(other, Created: false, locked.CurrentBalance - amount);
            }

            paymentId = payment.Id;
        }

        db.ChangeTracker.Clear();
        var view = (await ViewsAsync(db.SalesPayments.AsNoTracking().Where(p => p.Id == paymentId), cancellationToken).ConfigureAwait(false)).Single();
        var after = await db.Customers.AsNoTracking().Where(c => c.Id == customer.Id).Select(c => c.CurrentBalance).FirstAsync(cancellationToken).ConfigureAwait(false);
        return new PaymentCollected(view, Created: true, after);
    }

    public async Task<Result<PagedResult<PaymentView>>> ListAsync(PaymentListQuery query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var page = new PageRequest(query.Page, query.PageSize);
        var payments = db.SalesPayments.AsNoTracking();
        if (query.CustomerId is { } customerId)
        {
            payments = payments.Where(p => p.CustomerId == customerId);
        }

        if (query.From is { } from)
        {
            var start = await time.StartOfDayAsync(from, cancellationToken).ConfigureAwait(false);
            payments = payments.Where(p => p.PaymentDate >= start);
        }

        if (query.To is { } to)
        {
            var end = await time.StartOfDayAsync(to.AddDays(1), cancellationToken).ConfigureAwait(false);
            payments = payments.Where(p => p.PaymentDate < end);
        }

        var total = await payments.CountAsync(cancellationToken).ConfigureAwait(false);
        var items = await ViewsAsync(payments.OrderByDescending(p => p.PaymentDate).ThenByDescending(p => p.Id).Skip(page.Skip).Take(page.PageSize), cancellationToken)
            .ConfigureAwait(false);
        return new PagedResult<PaymentView>(items, page.Page, page.PageSize, total);
    }

    private async Task<List<PaymentView>> ViewsAsync(IQueryable<SalesPayment> query, CancellationToken ct)
    {
        var rows = await query.Select(p => new
        {
            p.Id, p.ReceiptNo, p.PaymentKind, p.PaymentDate, p.CustomerId,
            CustomerName = db.Customers.Where(c => c.Id == p.CustomerId).Select(c => c.Name).FirstOrDefault(),
            Method = db.PaymentMethods.Where(m => m.Id == p.PaymentMethodId).Select(m => m.Name).First(),
            p.Amount, p.UnallocatedAmount, p.Reference,
        }).ToListAsync(ct).ConfigureAwait(false);
        var ids = rows.Select(r => r.Id).ToList();
        var allocations = await db.SalesPaymentAllocations.AsNoTracking().Where(a => ids.Contains(a.PaymentId))
            .Join(db.SalesInvoices, a => a.InvoiceId, i => i.Id, (a, i) => new { a.PaymentId, a.InvoiceId, i.InvoiceNo, a.Amount, Released = a.ReleasedAt != null, a.AllocatedAt })
            .OrderBy(a => a.AllocatedAt)
            .ToListAsync(ct).ConfigureAwait(false);
        return rows.Select(r => new PaymentView(
            r.Id, r.ReceiptNo, BillingNames.Of(r.PaymentKind), r.PaymentDate, r.CustomerId, r.CustomerName, r.Method, r.Amount, r.UnallocatedAmount, r.Reference,
            allocations.Where(a => a.PaymentId == r.Id).Select(a => new PaymentAllocationView(a.InvoiceId, a.InvoiceNo, a.Amount, a.Released)).ToList())).ToList();
    }

    /// <summary>The branch the receipt is booked in: the invoice's, else the user's first branch.</summary>
    private async Task<Guid?> BranchAsync(Guid? invoiceId, CancellationToken ct)
    {
        if (invoiceId is { } id)
        {
            return await db.SalesInvoices.AsNoTracking().Where(i => i.Id == id).Select(i => (Guid?)i.BranchId).FirstOrDefaultAsync(ct).ConfigureAwait(false);
        }

        var userId = context.UserId;
        var assigned = await db.UserBranches.AsNoTracking().Where(ub => ub.UserId == userId).Select(ub => (Guid?)ub.BranchId).FirstOrDefaultAsync(ct).ConfigureAwait(false);
        return assigned ?? await db.BranchSet.AsNoTracking().Where(b => b.IsActive).OrderByDescending(b => b.IsDefault).Select(b => (Guid?)b.Id)
            .FirstOrDefaultAsync(ct).ConfigureAwait(false);
    }

    private async Task<PaymentView?> FindAsync(Guid clientTxnId, CancellationToken ct) =>
        (await ViewsAsync(db.SalesPayments.AsNoTracking().Where(p => p.ClientTransactionId == clientTxnId), ct).ConfigureAwait(false)).FirstOrDefault();
}
