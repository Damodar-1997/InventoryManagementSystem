using Inventory.Domain.Common;
using Inventory.Shared;

namespace Inventory.Domain.Billing;

public enum CustomerType
{
    Retail,
    Wholesale,
    Business,
}

/// <summary>
/// A customer (sales.customers). Never deleted: deactivated, so old invoices keep their customer. The balance is kept
/// by <see cref="PartyLedgerEntry"/> rows: positive means the customer owes the business, negative is customer credit
/// (an advance or a refund owed).
/// </summary>
public sealed class Customer : ITenantOwned, IAuditable
{
    public const int NameMaxLength = 200;
    public const int CodeMaxLength = 20;
    public const int AddressMaxLength = 200;
    public const decimal MaxAmount = 9_999_999_999m;

    private Customer()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    public string? Code { get; private set; }

    public string Name { get; private set; } = null!;

    public string? Phone { get; private set; }

    public string? Email { get; private set; }

    public string? Gstin { get; private set; }

    /// <summary>GST state code for the place of supply (from the GSTIN when there is one).</summary>
    public string? StateCode { get; private set; }

    public string? AddressLine1 { get; private set; }

    public string? AddressLine2 { get; private set; }

    public string? City { get; private set; }

    public string? PostalCode { get; private set; }

    public CustomerType CustomerType { get; private set; }

    /// <summary>Null = no credit sales (cash only). Zero is the same.</summary>
    public decimal? CreditLimit { get; private set; }

    public decimal OpeningBalance { get; private set; }

    public decimal CurrentBalance { get; private set; }

    public bool IsActive { get; private set; } = true;

    /// <summary>PostgreSQL xmin: saving with an old version is refused instead of overwriting.</summary>
    public uint Version { get; private set; }

    public DateTimeOffset CreatedAt { get; private set; }

    public Guid? CreatedBy { get; private set; }

    public DateTimeOffset? UpdatedAt { get; private set; }

    public Guid? UpdatedBy { get; private set; }

    /// <summary>The single line printed on an invoice.</summary>
    public string? AddressText =>
        string.Join(", ", new[] { AddressLine1, AddressLine2, City, PostalCode }.Where(p => !string.IsNullOrWhiteSpace(p))) is { Length: > 0 } text ? text : null;

    /// <summary>
    /// Creates a customer with a zero balance; an opening balance is posted as the first ledger entry. A customer added
    /// offline keeps the id the phone gave it (<paramref name="id"/>), so the phone's offline bills can name it.
    /// </summary>
    public static Customer Create(CustomerDetails details, decimal? creditLimit, DateTimeOffset now, Guid? id = null)
    {
        ArgumentNullException.ThrowIfNull(details);
        var customer = new Customer { Id = id ?? Ids.New(now), CreatedAt = now, CreditLimit = creditLimit };
        customer.Apply(details);
        return customer;
    }

    public void Apply(CustomerDetails details)
    {
        ArgumentNullException.ThrowIfNull(details);
        Code = details.Code;
        Name = details.Name;
        Phone = details.Phone;
        Email = details.Email;
        Gstin = details.Gstin;
        StateCode = details.StateCode;
        AddressLine1 = details.AddressLine1;
        AddressLine2 = details.AddressLine2;
        City = details.City;
        PostalCode = details.PostalCode;
        CustomerType = details.CustomerType;
    }

    /// <summary>Records the opening balance (positive = they owe). Post the matching ledger entry with it.</summary>
    public void SetOpeningBalance(decimal amount)
    {
        if (OpeningBalance != 0)
        {
            throw new InvalidOperationException("The opening balance is set once.");
        }

        OpeningBalance = amount;
    }

    public void SetCreditLimit(decimal? limit) => CreditLimit = limit;

    public void SetActive(bool active) => IsActive = active;

    /// <summary>Moves the balance by a ledger entry (debit raises what they owe, credit lowers it); returns the new balance.</summary>
    public decimal Post(decimal debit, decimal credit)
    {
        CurrentBalance += debit - credit;
        return CurrentBalance;
    }

    /// <summary>How much more may be sold on credit; null when no credit is allowed.</summary>
    public decimal? CreditAvailable => CreditLimit is > 0 ? CreditLimit.Value - CurrentBalance : null;
}

/// <summary>Customer fields set from the form, already trimmed and validated.</summary>
public sealed record CustomerDetails(
    string? Code,
    string Name,
    string? Phone,
    string? Email,
    string? Gstin,
    string? StateCode,
    string? AddressLine1,
    string? AddressLine2,
    string? City,
    string? PostalCode,
    CustomerType CustomerType);

/// <summary>
/// One line of a customer's (later also a supplier's) account (finance.party_ledger_entries). Append-only: a
/// correction is a new entry. Debit = the party owes more; credit = less.
/// </summary>
public sealed class PartyLedgerEntry : ITenantOwned
{
    private PartyLedgerEntry()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    public Guid? CustomerId { get; private set; }

    public Guid? SupplierId { get; private set; }

    public DateTimeOffset EntryDate { get; private set; }

    public string EntryType { get; private set; } = null!;

    public decimal Debit { get; private set; }

    public decimal Credit { get; private set; }

    public decimal BalanceAfter { get; private set; }

    public string ReferenceType { get; private set; } = null!;

    public Guid ReferenceId { get; private set; }

    public string? ReferenceNo { get; private set; }

    public string? Narration { get; private set; }

    public DateTimeOffset CreatedAt { get; private set; }

    public Guid? CreatedBy { get; private set; }

    /// <summary>Posts to the customer's balance and returns the entry to add.</summary>
    public static PartyLedgerEntry ForCustomer(
        Customer customer, string entryType, decimal debit, decimal credit, string referenceType, Guid referenceId, string? referenceNo,
        string? narration, Guid? by, DateTimeOffset now)
    {
        ArgumentNullException.ThrowIfNull(customer);
        if ((debit == 0) == (credit == 0) || debit < 0 || credit < 0)
        {
            throw new ArgumentException("A ledger entry is either a debit or a credit, above zero.");
        }

        return new PartyLedgerEntry
        {
            Id = Ids.New(now),
            CustomerId = customer.Id,
            EntryDate = now,
            EntryType = entryType,
            Debit = debit,
            Credit = credit,
            BalanceAfter = customer.Post(debit, credit),
            ReferenceType = referenceType,
            ReferenceId = referenceId,
            ReferenceNo = referenceNo,
            Narration = narration,
            CreatedAt = now,
            CreatedBy = by,
        };
    }
}

/// <summary>Entry types of the customer ledger.</summary>
public static class LedgerEntryTypes
{
    public const string Opening = "opening";
    public const string Invoice = "invoice";
    public const string InvoiceCancel = "invoice_cancel";
    public const string Receipt = "receipt";
    public const string Refund = "refund";
}
