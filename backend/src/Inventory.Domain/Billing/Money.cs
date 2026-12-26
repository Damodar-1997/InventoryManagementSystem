using Inventory.Domain.Common;
using Inventory.Shared;

namespace Inventory.Domain.Billing;

public enum MoneyAccountType
{
    Cash,
    Bank,
    Wallet,
}

public enum PaymentMethodType
{
    Cash,
    Upi,
    Card,
    Bank,
    Other,
}

/// <summary>
/// Where money lands: a cash drawer or a bank account (finance.money_accounts). Every business starts with
/// "Counter cash" and "Bank"; managing accounts and cash sessions is Phase 6 (Finance).
/// </summary>
public sealed class MoneyAccount : ITenantOwned, IAuditable
{
    private MoneyAccount()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    public Guid? BranchId { get; private set; }

    public MoneyAccountType AccountType { get; private set; }

    public string Name { get; private set; } = null!;

    public decimal OpeningBalance { get; private set; }

    public decimal CurrentBalance { get; private set; }

    public bool IsActive { get; private set; } = true;

    public DateTimeOffset CreatedAt { get; private set; }

    public Guid? CreatedBy { get; private set; }

    public DateTimeOffset? UpdatedAt { get; private set; }

    public Guid? UpdatedBy { get; private set; }

    public static MoneyAccount Create(Guid tenantId, MoneyAccountType type, string name, Guid? branchId, DateTimeOffset now) => new()
    {
        Id = Ids.New(now),
        TenantId = tenantId,
        AccountType = type,
        Name = name,
        BranchId = branchId,
        CreatedAt = now,
    };
}

/// <summary>A way to pay (finance.payment_methods): Cash, UPI, Card, Bank transfer; each lands in an account.</summary>
public sealed class PaymentMethod : ITenantOwned
{
    private PaymentMethod()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    public string Code { get; private set; } = null!;

    public string Name { get; private set; } = null!;

    public PaymentMethodType MethodType { get; private set; }

    public Guid? DefaultAccountId { get; private set; }

    /// <summary>A reference (UPI transaction id, card last 4, cheque number) is asked for.</summary>
    public bool RequiresReference { get; private set; }

    public bool IsActive { get; private set; } = true;

    public short SortOrder { get; private set; }

    public static PaymentMethod Create(Guid tenantId, string code, string name, PaymentMethodType type, Guid accountId, bool requiresReference, short sortOrder, DateTimeOffset now) => new()
    {
        Id = Ids.New(now),
        TenantId = tenantId,
        Code = code,
        Name = name,
        MethodType = type,
        DefaultAccountId = accountId,
        RequiresReference = requiresReference,
        SortOrder = sortOrder,
    };
}

/// <summary>Money in or out of an account (finance.payment_transactions). Append-only; a reversal is a new row.</summary>
public sealed class PaymentTransaction : ITenantOwned
{
    public const string SaleReceipt = "sale_receipt";
    public const string CustomerRefund = "customer_refund";

    private PaymentTransaction()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    public Guid AccountId { get; private set; }

    /// <summary>"in" or "out".</summary>
    public string Direction { get; private set; } = null!;

    public decimal Amount { get; private set; }

    public string Category { get; private set; } = null!;

    public Guid? PaymentMethodId { get; private set; }

    public string ReferenceType { get; private set; } = null!;

    public Guid ReferenceId { get; private set; }

    public string? ReferenceNo { get; private set; }

    public DateTimeOffset OccurredAt { get; private set; }

    public Guid? ReversalOfId { get; private set; }

    public string? Notes { get; private set; }

    public DateTimeOffset CreatedAt { get; private set; }

    public Guid? CreatedBy { get; private set; }

    /// <summary>The account balance is moved by the caller with one SQL increment, so two tills never overwrite each other.</summary>
    public static PaymentTransaction Create(
        Guid accountId, bool moneyIn, decimal amount, string category, Guid? methodId, string referenceType, Guid referenceId,
        string? referenceNo, Guid? reversalOfId, Guid? by, DateTimeOffset now)
    {
        if (amount <= 0)
        {
            throw new ArgumentOutOfRangeException(nameof(amount), "A money movement is above zero.");
        }

        return new PaymentTransaction
        {
            Id = Ids.New(now),
            AccountId = accountId,
            Direction = moneyIn ? "in" : "out",
            Amount = amount,
            Category = category,
            PaymentMethodId = methodId,
            ReferenceType = referenceType,
            ReferenceId = referenceId,
            ReferenceNo = referenceNo,
            OccurredAt = now,
            ReversalOfId = reversalOfId,
            CreatedAt = now,
            CreatedBy = by,
        };
    }
}
