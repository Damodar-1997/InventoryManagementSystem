using Inventory.Domain.Common;
using Inventory.Shared;

namespace Inventory.Domain.Billing;

public enum PaymentKind
{
    /// <summary>Money received, allocated to invoices (any remainder stays as customer credit).</summary>
    Receipt,

    /// <summary>Money received before any invoice: customer credit until applied.</summary>
    Advance,

    /// <summary>Money paid back to the customer.</summary>
    Refund,
}

/// <summary>
/// Money received from or refunded to a customer (sales.sales_payments). A receipt is allocated to one or more
/// invoices; what is not allocated is customer credit, applied to later invoices.
/// </summary>
public sealed class SalesPayment : ITenantOwned
{
    public const int ReferenceMaxLength = 50;

    private readonly List<SalesPaymentAllocation> _allocations = [];

    private SalesPayment()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    public string ReceiptNo { get; private set; } = null!;

    public Guid BranchId { get; private set; }

    public Guid? CustomerId { get; private set; }

    public PaymentKind PaymentKind { get; private set; }

    public DateTimeOffset PaymentDate { get; private set; }

    public decimal Amount { get; private set; }

    public Guid PaymentMethodId { get; private set; }

    public Guid AccountId { get; private set; }

    public string? Reference { get; private set; }

    public decimal UnallocatedAmount { get; private set; }

    public Guid ClientTransactionId { get; private set; }

    /// <summary>For a refund: the invoice whose cancellation it settles.</summary>
    public Guid? RefundForInvoiceId { get; private set; }

    public DateTimeOffset CreatedAt { get; private set; }

    public Guid? CreatedBy { get; private set; }

    public uint Version { get; private set; }

    public IReadOnlyList<SalesPaymentAllocation> Allocations => _allocations;

    public static SalesPayment Create(
        string receiptNo, Guid branchId, Guid? customerId, PaymentKind kind, decimal amount, PaymentMethod method, string? reference,
        Guid clientTransactionId, Guid? refundForInvoiceId, Guid? by, DateTimeOffset now)
    {
        ArgumentNullException.ThrowIfNull(method);
        if (amount <= 0)
        {
            throw new ArgumentOutOfRangeException(nameof(amount), "A payment is above zero.");
        }

        return new SalesPayment
        {
            Id = Ids.New(now),
            ReceiptNo = receiptNo,
            BranchId = branchId,
            CustomerId = customerId,
            PaymentKind = kind,
            PaymentDate = now,
            Amount = amount,
            PaymentMethodId = method.Id,
            AccountId = method.DefaultAccountId ?? throw new InvalidOperationException("The payment method has no account."),
            Reference = reference,
            UnallocatedAmount = kind == PaymentKind.Refund ? 0 : amount,
            ClientTransactionId = clientTransactionId,
            RefundForInvoiceId = refundForInvoiceId,
            CreatedAt = now,
            CreatedBy = by,
        };
    }

    /// <summary>Allocates part of the unallocated amount to an invoice; returns the allocation to add.</summary>
    public SalesPaymentAllocation Allocate(Guid invoiceId, decimal amount, DateTimeOffset now)
    {
        if (amount <= 0 || amount > UnallocatedAmount)
        {
            throw new InvalidOperationException("An allocation is above zero and at most the unallocated amount.");
        }

        UnallocatedAmount -= amount;
        var allocation = SalesPaymentAllocation.Create(Id, invoiceId, amount, now);
        _allocations.Add(allocation);
        return allocation;
    }

    /// <summary>Gives a released allocation back as unallocated credit.</summary>
    public void Release(SalesPaymentAllocation allocation, Guid? by, DateTimeOffset now)
    {
        ArgumentNullException.ThrowIfNull(allocation);
        allocation.Release(by, now);
        UnallocatedAmount += allocation.Amount;
    }

    /// <summary>Uses unallocated credit for a refund (the refund is its own payment row).</summary>
    public void UseForRefund(decimal amount)
    {
        if (amount <= 0 || amount > UnallocatedAmount)
        {
            throw new InvalidOperationException("A refund uses at most the unallocated amount.");
        }

        UnallocatedAmount -= amount;
    }
}

/// <summary>
/// Part of a payment applied to an invoice (sales.sales_payment_allocations). Kept when an invoice is cancelled:
/// released (with who and when) rather than deleted, so the history stays.
/// </summary>
public sealed class SalesPaymentAllocation : ITenantOwned
{
    private SalesPaymentAllocation()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    public Guid PaymentId { get; private set; }

    public Guid InvoiceId { get; private set; }

    public decimal Amount { get; private set; }

    public DateTimeOffset AllocatedAt { get; private set; }

    public DateTimeOffset? ReleasedAt { get; private set; }

    public Guid? ReleasedBy { get; private set; }

    public bool IsActive => ReleasedAt is null;

    internal static SalesPaymentAllocation Create(Guid paymentId, Guid invoiceId, decimal amount, DateTimeOffset now) => new()
    {
        Id = Ids.New(now),
        PaymentId = paymentId,
        InvoiceId = invoiceId,
        Amount = amount,
        AllocatedAt = now,
    };

    internal void Release(Guid? by, DateTimeOffset now)
    {
        if (ReleasedAt is not null)
        {
            throw new InvalidOperationException("This allocation was already released.");
        }

        ReleasedAt = now;
        ReleasedBy = by;
    }
}
