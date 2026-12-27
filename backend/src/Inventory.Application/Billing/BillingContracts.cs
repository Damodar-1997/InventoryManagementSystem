using Inventory.Application.Notifications;
using Inventory.Shared.Paging;
using Inventory.Shared.Results;

namespace Inventory.Application.Billing;

// ---- Customers -----------------------------------------------------------------------------------------------------

/// <summary>Customer list filters: search on name, phone, code or GSTIN; status active (default), inactive or all; due = only those who owe.</summary>
public sealed record CustomerListQuery(string? Q, string? Status, bool? Due, int? Page, int? PageSize);

public sealed record CustomerListItem(
    Guid Id,
    string? Code,
    string Name,
    string? Phone,
    string? Gstin,
    string CustomerType,
    decimal? CreditLimit,
    decimal Balance,
    bool IsActive);

public sealed record CustomerView(
    Guid Id,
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
    string CustomerType,
    decimal? CreditLimit,
    decimal OpeningBalance,
    decimal Balance,
    decimal? CreditAvailable,
    decimal UnusedCredit,
    bool IsActive,
    uint Version);

/// <summary>
/// Create or update a customer. Credit limit needs customers.credit_limit.manage; opening balance is set only on
/// create. Version is required on update (concurrency).
/// </summary>
public sealed record CustomerRequest(
    string? Code,
    string? Name,
    string? Phone,
    string? Email,
    string? Gstin,
    string? StateCode,
    string? AddressLine1,
    string? AddressLine2,
    string? City,
    string? PostalCode,
    string? CustomerType,
    decimal? CreditLimit,
    decimal? OpeningBalance,
    bool? IsActive,
    uint? Version);

/// <summary>Customer ledger filters (dates in the business's calendar).</summary>
public sealed record LedgerQuery(DateOnly? From, DateOnly? To, int? Page, int? PageSize);

public sealed record LedgerEntryView(
    Guid Id,
    DateTimeOffset EntryDate,
    string EntryType,
    decimal Debit,
    decimal Credit,
    decimal BalanceAfter,
    string ReferenceType,
    Guid ReferenceId,
    string? ReferenceNo,
    string? Narration);

public sealed record CustomerLedgerView(CustomerView Customer, PagedResult<LedgerEntryView> Entries);

/// <summary>A customer as offered on the billing screen.</summary>
public sealed record CustomerPick(Guid Id, string Name, string? Phone, string? Gstin, string? StateCode, decimal Balance, decimal? CreditAvailable, decimal UnusedCredit);

public interface ICustomerService
{
    Task<PagedResult<CustomerListItem>> ListAsync(CustomerListQuery query, CancellationToken cancellationToken);

    Task<IReadOnlyList<CustomerPick>> LookupAsync(string? q, CancellationToken cancellationToken);

    Task<Result<CustomerView>> GetAsync(Guid id, CancellationToken cancellationToken);

    Task<Result<CustomerView>> CreateAsync(CustomerRequest request, CancellationToken cancellationToken);

    Task<Result<CustomerView>> UpdateAsync(Guid id, CustomerRequest request, CancellationToken cancellationToken);

    Task<Result<CustomerLedgerView>> LedgerAsync(Guid id, LedgerQuery query, CancellationToken cancellationToken);
}

// ---- Billing setup and products --------------------------------------------------------------------------------------

public sealed record PaymentMethodView(Guid Id, string Code, string Name, string MethodType, bool RequiresReference);

/// <summary>
/// Sales settings (platform.tenant_settings). <see cref="UpiId"/> is the business's UPI ID (VPA, e.g. shop@okhdfcbank):
/// the billing screen shows a UPI QR code for it, with the amount to pay, when a customer pays by UPI.
/// <see cref="UpiPayeeName"/> is the name the customer's UPI app shows; the business's display name when empty.
/// </summary>
/// <summary>
/// Billing rules. <see cref="WhatsAppFooter"/>: the closing line of WhatsApp messages typed in for the cashier (when the
/// business has not connected WhatsApp, its buttons open WhatsApp with the message ready).
/// </summary>
public sealed record SalesSettings(
    bool RoundOff, decimal DiscountLimitPercent, bool AllowPriceEdit, string? UpiId = null, string? UpiPayeeName = null,
    string? WhatsAppFooter = null)
{
    public const int WhatsAppFooterMaxLength = 200;
}

/// <summary>What the billing screen needs: where it sells from, how it taxes, payment methods and what the user may do.</summary>
public sealed record BillingSetup(
    IReadOnlyList<BillingWarehouse> Warehouses,
    IReadOnlyList<PaymentMethodView> PaymentMethods,
    SalesSettings Settings,
    bool ChargeTax,
    string InvoiceType,
    string? SellerStateCode,
    bool CanOverridePrice,
    bool CanDiscountAboveLimit,
    bool CanManageCustomers,
    IReadOnlyList<SaleCategory> Categories,
    MessagingStatus? Messaging = null);

/// <summary>An active category with active products in it: a tab on the billing screen.</summary>
public sealed record SaleCategory(Guid Id, string Name, int ProductCount);

/// <summary>Products for the billing screen: a search (barcode, name, SKU) or, with no search, browsing (optionally one category).</summary>
public sealed record SaleProductQuery(string? Q, Guid? WarehouseId, Guid? CategoryId, bool? Browse);

public sealed record BillingWarehouse(Guid Id, string Name, Guid BranchId, string BranchName, string? StateCode, bool IsDefault);

public sealed record SaleUnit(Guid UnitId, string Code, short Decimals, decimal Factor, decimal Price, decimal? MinPrice, decimal? Mrp, bool IsDefault);

public sealed record SaleBatch(Guid Id, string BatchNo, DateOnly? ExpiryDate, decimal Available);

/// <summary>A product as sold on the billing screen, with stock in the chosen warehouse. MatchedUnitId: the pack a scanned barcode belongs to.</summary>
public sealed record SaleProduct(
    Guid Id,
    string Sku,
    string Name,
    string? HsnCode,
    decimal GstRate,
    bool PriceIncludesTax,
    string TrackingMode,
    decimal Available,
    IReadOnlyList<SaleUnit> Units,
    IReadOnlyList<SaleBatch> Batches,
    string? MatchedBarcode,
    Guid? MatchedUnitId,
    Guid? CategoryId,
    // ImageId changes when the picture changes, so the screen knows to fetch it again. Null: no picture.
    Guid? ImageId,
    string? Brand = null,
    string? Model = null);

// ---- Invoices ------------------------------------------------------------------------------------------------------

/// <summary>A line as entered. UnitPrice null = the list price; DiscountAmount wins over DiscountPercent.</summary>
public sealed record InvoiceLineRequest(Guid ProductId, Guid? UnitId, Guid? BatchId, decimal Quantity, decimal? UnitPrice, decimal? DiscountPercent, decimal? DiscountAmount);

public sealed record PaymentLineRequest(Guid PaymentMethodId, decimal Amount, string? Reference);

/// <summary>
/// A sale. ClientTransactionId makes it safe to send twice (the second returns the first invoice). The server
/// recomputes every amount. Payments may total less than the bill only for a customer with credit; more only for a
/// customer (the rest stays as their credit). UseCredit applies the customer's unused advance first. CustomerEmail
/// (walk-in, or a customer with none saved) is where the bill is e-mailed when the business sends bills automatically.
/// </summary>
public sealed record CreateInvoiceRequest(
    Guid? ClientTransactionId,
    Guid? WarehouseId,
    Guid? CustomerId,
    string? CustomerName,
    string? CustomerPhone,
    IReadOnlyList<InvoiceLineRequest>? Lines,
    decimal? InvoiceDiscount,
    IReadOnlyList<PaymentLineRequest>? Payments,
    bool? UseCredit,
    string? Notes,
    string? CustomerEmail = null);

/// <summary>Invoice list filters: search on number, customer name or phone; status posted, cancelled or all; payment unpaid, partial, paid or due.</summary>
public sealed record InvoiceListQuery(string? Q, DateOnly? From, DateOnly? To, string? Status, string? Payment, Guid? CustomerId, Guid? WarehouseId, int? Page, int? PageSize);

public sealed record InvoiceListItem(
    Guid Id,
    string InvoiceNo,
    DateOnly InvoiceDate,
    DateTimeOffset CreatedAt,
    string InvoiceType,
    string Status,
    string PaymentStatus,
    Guid? CustomerId,
    string? CustomerName,
    string? CustomerPhone,
    int LineCount,
    decimal GrandTotal,
    decimal AmountPaid,
    decimal AmountDue);

public sealed record InvoiceLineView(
    short LineNo,
    Guid ProductId,
    string ProductName,
    string? HsnCode,
    string? BatchNo,
    DateOnly? ExpiryDate,
    string UnitCode,
    decimal Quantity,
    decimal? Mrp,
    decimal UnitPrice,
    bool PriceOverridden,
    decimal DiscountPercent,
    decimal DiscountAmount,
    decimal InvoiceDiscountShare,
    decimal TaxableAmount,
    decimal GstRate,
    decimal CgstAmount,
    decimal SgstAmount,
    decimal IgstAmount,
    decimal LineTotal);

public sealed record InvoicePaymentView(Guid PaymentId, string ReceiptNo, string Method, decimal Amount, string? Reference, DateTimeOffset At, bool Released);

public sealed record TaxSummaryRow(decimal Rate, decimal Taxable, decimal Cgst, decimal Sgst, decimal Igst);

/// <summary>The seller block printed on the invoice.</summary>
public sealed record SellerView(string Name, string? Gstin, string? Pan, string? StateCode, string? Address, string? Phone, string BranchName);

public sealed record InvoiceView(
    Guid Id,
    string InvoiceNo,
    string InvoiceType,
    DateOnly InvoiceDate,
    DateTimeOffset CreatedAt,
    string? CreatedByName,
    string Status,
    string PaymentStatus,
    SellerView Seller,
    Guid WarehouseId,
    Guid? CustomerId,
    string? CustomerName,
    string? CustomerPhone,
    string? CustomerGstin,
    string? BillingAddress,
    string PlaceOfSupply,
    bool IsInterstate,
    IReadOnlyList<InvoiceLineView> Lines,
    IReadOnlyList<TaxSummaryRow> TaxSummary,
    decimal Subtotal,
    decimal ItemDiscountTotal,
    decimal InvoiceDiscount,
    decimal TaxableAmount,
    decimal CgstAmount,
    decimal SgstAmount,
    decimal IgstAmount,
    decimal RoundOff,
    decimal GrandTotal,
    decimal AmountPaid,
    decimal AmountDue,
    IReadOnlyList<InvoicePaymentView> Payments,
    string? Notes,
    DateTimeOffset? CancelledAt,
    string? CancelReason,
    bool CanCancel);

/// <summary>Warnings: what an offline bill was posted despite (price changed since the phone synced, stock below zero …).</summary>
public sealed record InvoiceCreated(InvoiceView Invoice, bool Created, IReadOnlyList<string>? Warnings = null);

/// <summary>Cancel an invoice. Refund: pay the received money back now (always for a walk-in) instead of keeping it as customer credit.</summary>
public sealed record CancelInvoiceRequest(string? Reason, bool? Refund, Guid? RefundMethodId);

public interface IInvoiceService
{
    Task<Result<BillingSetup>> SetupAsync(CancellationToken cancellationToken);

    Task<Result<IReadOnlyList<SaleProduct>>> FindProductsAsync(SaleProductQuery query, CancellationToken cancellationToken);

    Task<Result<InvoiceCreated>> CreateAsync(CreateInvoiceRequest request, CancellationToken cancellationToken);

    /// <summary>An offline bill pushed by a phone (docs/design/05 §5): same checks, with the phone's number, date and prices.</summary>
    Task<Result<InvoiceCreated>> CreateOfflineAsync(CreateInvoiceRequest request, Sync.OfflineSale offline, CancellationToken cancellationToken);

    Task<Result<PagedResult<InvoiceListItem>>> ListAsync(InvoiceListQuery query, CancellationToken cancellationToken);

    Task<Result<InvoiceView>> GetAsync(Guid id, bool reprint, CancellationToken cancellationToken);

    Task<Result<InvoiceView>> CancelAsync(Guid id, CancelInvoiceRequest request, CancellationToken cancellationToken);

    Task<Result<SalesSettings>> GetSettingsAsync(CancellationToken cancellationToken);

    Task<Result<SalesSettings>> UpdateSettingsAsync(SalesSettings settings, CancellationToken cancellationToken);
}

// ---- Payments (collection) -----------------------------------------------------------------------------------------

/// <summary>
/// Money received from a customer. InvoiceId null: applied to their oldest unpaid invoices first; what is left (or
/// all of it, when nothing is due) stays as their credit (an advance).
/// </summary>
public sealed record CollectPaymentRequest(Guid? ClientTransactionId, Guid? CustomerId, Guid? PaymentMethodId, decimal? Amount, string? Reference, Guid? InvoiceId);

public sealed record PaymentAllocationView(Guid InvoiceId, string InvoiceNo, decimal Amount, bool Released);

public sealed record PaymentView(
    Guid Id,
    string ReceiptNo,
    string PaymentKind,
    DateTimeOffset PaymentDate,
    Guid? CustomerId,
    string? CustomerName,
    string Method,
    decimal Amount,
    decimal Unallocated,
    string? Reference,
    IReadOnlyList<PaymentAllocationView> Allocations);

public sealed record PaymentCollected(PaymentView Payment, bool Created, decimal CustomerBalance);

public sealed record PaymentListQuery(Guid? CustomerId, DateOnly? From, DateOnly? To, int? Page, int? PageSize);

public interface IPaymentService
{
    Task<Result<PaymentCollected>> CollectAsync(CollectPaymentRequest request, CancellationToken cancellationToken);

    Task<Result<PagedResult<PaymentView>>> ListAsync(PaymentListQuery query, CancellationToken cancellationToken);
}
