using Inventory.Domain.Common;

namespace Inventory.Domain.Documents;

/// <summary>
/// A gap-free number series (sys.document_sequences), per tenant, optional branch and device, document type and
/// fiscal year. Numbers are taken under a row lock inside the posting transaction, so a rolled-back document gives
/// its number back. Invoices (Phase 5, a GST requirement) use the same table.
/// </summary>
public sealed class DocumentSequence : ITenantOwned
{
    private DocumentSequence()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    /// <summary>Null for a tenant-wide series.</summary>
    public Guid? BranchId { get; private set; }

    /// <summary>Set for an offline series reserved for one device (Phase 9).</summary>
    public Guid? DeviceId { get; private set; }

    public string DocumentType { get; private set; } = null!;

    /// <summary>Start year of the fiscal year, e.g. 2026 for FY 2026-27.</summary>
    public short FiscalYear { get; private set; }

    public string Prefix { get; private set; } = null!;

    public long NextNumber { get; private set; }

    public short Padding { get; private set; }
}

/// <summary>Document types that take a number from <see cref="DocumentSequence"/>.</summary>
public static class DocumentTypes
{
    public const string StockAdjustment = "stock_adjustment";
    public const string SalesInvoice = "sales_invoice";
    public const string SalesReceipt = "sales_receipt";
}

/// <summary>Indian fiscal years run from 1 April to 31 March.</summary>
public static class FiscalYears
{
    public static short Of(DateOnly date) => (short)(date.Month >= 4 ? date.Year : date.Year - 1);

    /// <summary>"26-27" for FY 2026-27.</summary>
    public static string Label(short fiscalYear) => $"{fiscalYear % 100:D2}-{(fiscalYear + 1) % 100:D2}";
}
