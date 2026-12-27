using Inventory.Domain.Common;
using Inventory.Shared;

namespace Inventory.Domain.Billing;

public enum InvoiceType
{
    TaxInvoice,
    BillOfSupply,
}

public enum InvoiceStatus
{
    Posted,
    Cancelled,
}

public enum PaymentStatus
{
    Unpaid,
    Partial,
    Paid,
}

/// <summary>Seller, customer and place of supply printed on the invoice, fixed when it is issued.</summary>
public sealed record InvoiceParty(
    Guid? CustomerId,
    string? CustomerName,
    string? CustomerPhone,
    string? CustomerGstin,
    string? BillingAddress,
    string PlaceOfSupply,
    bool IsInterstate);

/// <summary>
/// A sales invoice (sales.sales_invoices): a GST tax invoice, or a bill of supply when no GST is charged. Issued
/// invoices are never edited or deleted (docs/design/04 §3.5): they are cancelled, which reverses their effects with
/// new rows and keeps the number.
/// </summary>
public sealed class SalesInvoice : ITenantOwned
{
    public const int NotesMaxLength = 500;
    public const int CancelReasonMaxLength = 300;
    public const int MaxLines = 300;

    private readonly List<SalesInvoiceItem> _items = [];

    private SalesInvoice()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    public string InvoiceNo { get; private set; } = null!;

    public InvoiceType InvoiceType { get; private set; }

    public short FiscalYear { get; private set; }

    public Guid BranchId { get; private set; }

    public Guid WarehouseId { get; private set; }

    public Guid? CustomerId { get; private set; }

    public string? CustomerName { get; private set; }

    public string? CustomerPhone { get; private set; }

    public string? CustomerGstin { get; private set; }

    public string? BillingAddress { get; private set; }

    public string PlaceOfSupply { get; private set; } = null!;

    public bool IsInterstate { get; private set; }

    /// <summary>The business day of the sale (tenant time zone).</summary>
    public DateOnly InvoiceDate { get; private set; }

    public InvoiceStatus Status { get; private set; }

    public PaymentStatus PaymentStatus { get; private set; }

    public decimal Subtotal { get; private set; }

    public decimal ItemDiscountTotal { get; private set; }

    public decimal InvoiceDiscount { get; private set; }

    public decimal TaxableAmount { get; private set; }

    public decimal CgstAmount { get; private set; }

    public decimal SgstAmount { get; private set; }

    public decimal IgstAmount { get; private set; }

    public decimal RoundOff { get; private set; }

    public decimal GrandTotal { get; private set; }

    public decimal AmountPaid { get; private set; }

    public decimal AmountCredited { get; private set; }

    /// <summary>Generated column: grand total − paid − credited.</summary>
    public decimal AmountDue { get; private set; }

    /// <summary>Cost of goods sold: Σ base quantity × average cost at posting.</summary>
    public decimal CostTotal { get; private set; }

    public Guid ClientTransactionId { get; private set; }

    public string? Notes { get; private set; }

    public DateTimeOffset? CancelledAt { get; private set; }

    public Guid? CancelledBy { get; private set; }

    public string? CancelReason { get; private set; }

    /// <summary>The phone that made the bill offline (org.devices); null for a bill made online.</summary>
    public Guid? DeviceId { get; private set; }

    /// <summary>When the phone made the bill (its own clock); null for a bill made online.</summary>
    public DateTimeOffset? DeviceCreatedAt { get; private set; }

    public DateTimeOffset CreatedAt { get; private set; }

    public Guid? CreatedBy { get; private set; }

    public uint Version { get; private set; }

    public IReadOnlyList<SalesInvoiceItem> Items => _items;

    /// <summary>Marks a bill pushed by a phone that made it offline (before it is saved).</summary>
    public void MadeOffline(Guid deviceId, DateTimeOffset deviceCreatedAt)
    {
        DeviceId = deviceId;
        DeviceCreatedAt = deviceCreatedAt;
    }

    public static SalesInvoice Create(
        string invoiceNo, InvoiceType type, short fiscalYear, Guid branchId, Guid warehouseId, InvoiceParty party, DateOnly date,
        BillResult totals, Guid clientTransactionId, string? notes, Guid? by, DateTimeOffset now)
    {
        ArgumentNullException.ThrowIfNull(party);
        ArgumentNullException.ThrowIfNull(totals);
        return new SalesInvoice
        {
            Id = Ids.New(now),
            InvoiceNo = invoiceNo,
            InvoiceType = type,
            FiscalYear = fiscalYear,
            BranchId = branchId,
            WarehouseId = warehouseId,
            CustomerId = party.CustomerId,
            CustomerName = party.CustomerName,
            CustomerPhone = party.CustomerPhone,
            CustomerGstin = party.CustomerGstin,
            BillingAddress = party.BillingAddress,
            PlaceOfSupply = party.PlaceOfSupply,
            IsInterstate = party.IsInterstate,
            InvoiceDate = date,
            Status = InvoiceStatus.Posted,
            PaymentStatus = totals.GrandTotal == 0 ? PaymentStatus.Paid : PaymentStatus.Unpaid,
            Subtotal = totals.Subtotal,
            ItemDiscountTotal = totals.ItemDiscountTotal,
            InvoiceDiscount = totals.InvoiceDiscount,
            TaxableAmount = totals.Taxable,
            CgstAmount = totals.Cgst,
            SgstAmount = totals.Sgst,
            IgstAmount = totals.Igst,
            RoundOff = totals.RoundOff,
            GrandTotal = totals.GrandTotal,
            AmountDue = totals.GrandTotal,
            ClientTransactionId = clientTransactionId,
            Notes = notes,
            CreatedAt = now,
            CreatedBy = by,
        };
    }

    public SalesInvoiceItem AddItem(SalesInvoiceItemData data, BillLineResult line, DateTimeOffset now)
    {
        ArgumentNullException.ThrowIfNull(data);
        ArgumentNullException.ThrowIfNull(line);
        var item = SalesInvoiceItem.Create(Id, (short)(_items.Count + 1), data, line, now);
        _items.Add(item);
        return item;
    }

    /// <summary>Records the cost of goods sold of a line once stock has been posted.</summary>
    public void RecordCost(SalesInvoiceItem item, decimal unitCost)
    {
        ArgumentNullException.ThrowIfNull(item);
        item.SetUnitCost(unitCost);
        CostTotal = _items.Sum(i => Math.Round(i.BaseQuantity * i.UnitCost, 2, MidpointRounding.AwayFromZero));
    }

    /// <summary>Recomputes paid amount and status from the active allocations (inside the same transaction).</summary>
    public void SetPaid(decimal amountPaid)
    {
        if (amountPaid < 0 || amountPaid > GrandTotal - AmountCredited)
        {
            throw new InvalidOperationException("Payments cannot exceed the invoice total.");
        }

        AmountPaid = amountPaid;
        AmountDue = GrandTotal - AmountPaid - AmountCredited;
        PaymentStatus = AmountDue == 0 ? PaymentStatus.Paid : AmountPaid == 0 && AmountCredited == 0 ? PaymentStatus.Unpaid : PaymentStatus.Partial;
    }

    public void Cancel(string reason, Guid? by, DateTimeOffset now)
    {
        if (Status != InvoiceStatus.Posted)
        {
            throw new InvalidOperationException("Only a posted invoice can be cancelled.");
        }

        // Payments were released to customer credit or refunded by the caller: nothing is paid or due any more.
        Status = InvoiceStatus.Cancelled;
        AmountPaid = 0;
        AmountDue = 0;
        PaymentStatus = PaymentStatus.Unpaid;
        CancelReason = reason;
        CancelledBy = by;
        CancelledAt = now;
    }
}

/// <summary>What a line sells, resolved by the billing service before totals are computed.</summary>
public sealed record SalesInvoiceItemData(
    Guid ProductId,
    string ProductName,
    string? HsnCode,
    Guid? BatchId,
    Guid UnitId,
    decimal ConversionFactor,
    decimal Quantity,
    decimal BaseQuantity,
    decimal? Mrp,
    decimal ListPrice,
    decimal UnitPrice,
    Guid? PriceOverriddenBy,
    decimal DiscountPercent);

/// <summary>One line of an invoice (sales.sales_invoice_items), with product details fixed when issued.</summary>
public sealed class SalesInvoiceItem : ITenantOwned
{
    private SalesInvoiceItem()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    public Guid InvoiceId { get; private set; }

    public short LineNo { get; private set; }

    public Guid ProductId { get; private set; }

    public string ProductName { get; private set; } = null!;

    public string? HsnCode { get; private set; }

    public Guid? BatchId { get; private set; }

    public Guid UnitId { get; private set; }

    public decimal ConversionFactor { get; private set; }

    public decimal Quantity { get; private set; }

    public decimal BaseQuantity { get; private set; }

    public decimal? Mrp { get; private set; }

    public decimal ListPrice { get; private set; }

    public decimal UnitPrice { get; private set; }

    public Guid? PriceOverriddenBy { get; private set; }

    public decimal DiscountPercent { get; private set; }

    public decimal DiscountAmount { get; private set; }

    public decimal InvoiceDiscountShare { get; private set; }

    public decimal TaxableAmount { get; private set; }

    public decimal GstRate { get; private set; }

    public decimal CgstAmount { get; private set; }

    public decimal SgstAmount { get; private set; }

    public decimal IgstAmount { get; private set; }

    public decimal LineTotal { get; private set; }

    /// <summary>Average cost per base unit when sold: the cost of goods sold.</summary>
    public decimal UnitCost { get; private set; }

    /// <summary>Base units returned so far (Phase 5 part B).</summary>
    public decimal QtyReturned { get; private set; }

    public DateTimeOffset CreatedAt { get; private set; }

    internal static SalesInvoiceItem Create(Guid invoiceId, short lineNo, SalesInvoiceItemData data, BillLineResult line, DateTimeOffset now) => new()
    {
        Id = Ids.New(now),
        InvoiceId = invoiceId,
        LineNo = lineNo,
        ProductId = data.ProductId,
        ProductName = data.ProductName,
        HsnCode = data.HsnCode,
        BatchId = data.BatchId,
        UnitId = data.UnitId,
        ConversionFactor = data.ConversionFactor,
        Quantity = data.Quantity,
        BaseQuantity = data.BaseQuantity,
        Mrp = data.Mrp,
        ListPrice = data.ListPrice,
        UnitPrice = data.UnitPrice,
        PriceOverriddenBy = data.PriceOverriddenBy,
        DiscountPercent = data.DiscountPercent,
        DiscountAmount = line.LineDiscount,
        InvoiceDiscountShare = line.InvoiceDiscountShare,
        TaxableAmount = line.Taxable,
        GstRate = line.TaxRate,
        CgstAmount = line.Cgst,
        SgstAmount = line.Sgst,
        IgstAmount = line.Igst,
        LineTotal = line.LineTotal,
        CreatedAt = now,
    };

    internal void SetUnitCost(decimal unitCost) => UnitCost = unitCost;
}
