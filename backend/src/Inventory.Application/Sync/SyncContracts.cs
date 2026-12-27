using System.Text.Json;
using Inventory.Application.Billing;
using Inventory.Shared.Paging;
using Inventory.Shared.Results;

namespace Inventory.Application.Sync;

// ---- Offline settings -----------------------------------------------------------------------------------------------

/// <summary>
/// How offline billing behaves (docs/design/05 §5, §7). AllowNegativeStock: an offline sale bigger than the server's
/// stock is posted anyway (stock goes below zero) and flagged; off, it is held for a manager. GraceHours: how long the
/// phone may be unlocked with the PIN without signing in online.
/// </summary>
public sealed record OfflineSettings(bool AllowNegativeStock, int GraceHours)
{
    public const int MinGraceHours = 1;
    public const int MaxGraceHours = 720;
    public static OfflineSettings Defaults { get; } = new(AllowNegativeStock: true, GraceHours: 72);
}

// ---- Devices --------------------------------------------------------------------------------------------------------

/// <summary>Registers this phone for offline billing. DeviceUid: the installation id the app generated.</summary>
public sealed record RegisterDeviceRequest(string? DeviceUid, string? Name, string? Platform, string? AppVersion);

/// <summary>
/// The phone's own invoice series. NextNumber is the next number the server knows for the fiscal year: the phone
/// uses the larger of this and its own counter.
/// </summary>
public sealed record DeviceRegistration(Guid DeviceId, string SeriesCode, short FiscalYear, string Prefix, long NextNumber, OfflineSettings Settings);

public sealed record DeviceListItem(
    Guid Id,
    string Name,
    string Platform,
    string? AppVersion,
    string SeriesCode,
    string RegisteredBy,
    string? LastUser,
    DateTimeOffset? LastSyncAt,
    DateTimeOffset CreatedAt,
    DateTimeOffset? RevokedAt,
    int OpenConflicts,
    int OfflineBills);

public sealed record DeviceListQuery(string? Status, int? Page, int? PageSize);

public interface IDeviceService
{
    Task<Result<DeviceRegistration>> RegisterAsync(RegisterDeviceRequest request, CancellationToken cancellationToken);

    Task<PagedResult<DeviceListItem>> ListAsync(DeviceListQuery query, CancellationToken cancellationToken);

    Task<Result<DeviceListItem>> RevokeAsync(Guid id, CancellationToken cancellationToken);

    Task<OfflineSettings> GetSettingsAsync(CancellationToken cancellationToken);

    Task<Result<OfflineSettings>> UpdateSettingsAsync(OfflineSettings settings, CancellationToken cancellationToken);
}

// ---- Pull (server → phone) -----------------------------------------------------------------------------------------

/// <summary>Cursor: what the last pull returned (opaque); empty to download everything.</summary>
public sealed record SyncPullQuery(Guid? DeviceId, string? Cursor, int? Limit);

public sealed record SyncBarcode(string Code, Guid? UnitId);

/// <summary>A product as the phone sells it: prices per unit (as the billing screen shows them) and barcodes.</summary>
public sealed record SyncProduct(
    Guid Id,
    string Sku,
    string Name,
    string? HsnCode,
    decimal GstRate,
    bool PriceIncludesTax,
    string TrackingMode,
    bool IsActive,
    Guid? CategoryId,
    Guid? ImageId,
    IReadOnlyList<SaleUnit> Units,
    IReadOnlyList<SyncBarcode> Barcodes,
    int? PriorityOrder = null,
    string? Brand = null,
    string? Model = null,
    string? Description = null,
    string? CategoryName = null);

/// <summary>Available stock of a product in a warehouse (all batches), in the base unit.</summary>
public sealed record SyncStock(Guid WarehouseId, Guid ProductId, decimal Available);

public sealed record SyncCustomer(
    Guid Id,
    string Name,
    string? Phone,
    string? Email,
    string? Gstin,
    string? StateCode,
    decimal CurrentBalance,
    decimal? CreditLimit,
    decimal? CreditAvailable,
    decimal UnusedCredit,
    bool IsActive);

public sealed record SyncChanges(IReadOnlyList<SyncProduct> Products, IReadOnlyList<SyncStock> Stock, IReadOnlyList<SyncCustomer> Customers);

/// <summary>
/// One page of changes. Reset: the phone must clear its copy first (the first download, or the user's warehouses
/// changed). HasMore: call again with Cursor at once. Setup: the billing setup (warehouses, payment methods, tax, settings).
/// </summary>
public sealed record SyncPull(
    SyncChanges Changes,
    string Cursor,
    bool HasMore,
    bool Reset,
    BillingSetup Setup,
    OfflineSettings Settings,
    DateTimeOffset ServerTime);

public interface ISyncPullService
{
    Task<Result<SyncPull>> PullAsync(SyncPullQuery query, CancellationToken cancellationToken);
}

// ---- Push (phone → server) -----------------------------------------------------------------------------------------

/// <summary>
/// One operation made on the phone. Operation: customer.create, sales_invoice.create or sales_payment.create.
/// DeviceSequence: its order on the phone. Payload: the operation's data (sent the same way every time).
/// </summary>
public sealed record SyncOperationRequest(Guid? ClientTransactionId, long? DeviceSequence, string? Operation, DateTimeOffset? DeviceCreatedAt, JsonElement? Payload);

public sealed record SyncPushRequest(Guid? DeviceId, IReadOnlyList<SyncOperationRequest>? Operations, string? AppVersion, string? DeviceName);

/// <summary>What was posted: the bill, receipt or customer id, its number, and warnings (price changed, stock below zero …).</summary>
public sealed record SyncOutcome(Guid? ServerId, string? Number, IReadOnlyList<string> Warnings);

/// <summary>Why an operation was held or refused, and a manager's decision on it.</summary>
public sealed record SyncProblem(string Type, string Message, Guid? BlockedBy, string? Resolution, string? ResolutionNotes);

/// <summary>Status: applied, duplicate (already applied), conflict, rejected or resolved (a manager decided).</summary>
public sealed record SyncOperationResult(Guid ClientTransactionId, string Status, SyncOutcome? Outcome, SyncProblem? Problem);

public sealed record SyncPushResult(IReadOnlyList<SyncOperationResult> Results, DateTimeOffset ServerTime);

/// <summary>Asks for the current state of operations the phone sent before (conflicts a manager may have decided).</summary>
public sealed record SyncStatusRequest(Guid? DeviceId, IReadOnlyList<Guid>? ClientTransactionIds);

public interface ISyncPushService
{
    Task<Result<SyncPushResult>> PushAsync(SyncPushRequest request, CancellationToken cancellationToken);

    Task<Result<SyncPushResult>> StatusAsync(SyncStatusRequest request, CancellationToken cancellationToken);
}

// ---- Conflicts (web) -----------------------------------------------------------------------------------------------

/// <summary>Status: open (default: conflicts waiting for a manager), resolved, rejected or all.</summary>
public sealed record SyncConflictQuery(string? Status, Guid? DeviceId, int? Page, int? PageSize);

public sealed record SyncConflictListItem(
    Guid Id,
    Guid ClientTransactionId,
    string Operation,
    string Status,
    string? Type,
    string Message,
    string Summary,
    decimal? Amount,
    Guid DeviceId,
    string DeviceName,
    string SeriesCode,
    string UserName,
    DateTimeOffset DeviceCreatedAt,
    DateTimeOffset ReceivedAt,
    Guid? BlockedBy,
    string? Resolution,
    string? ResolutionNotes,
    string? ResolvedBy,
    DateTimeOffset? ResolvedAt,
    string? ResultNumber);

/// <summary>A conflict with what the phone sent (lines, payments) for the manager to read before deciding.</summary>
public sealed record SyncConflictView(SyncConflictListItem Item, JsonElement Payload, IReadOnlyDictionary<string, object?>? Details, IReadOnlyList<string> Warnings);

public sealed record ResolveConflictRequest(string? Notes);

public interface ISyncConflictService
{
    Task<PagedResult<SyncConflictListItem>> ListAsync(SyncConflictQuery query, CancellationToken cancellationToken);

    Task<Result<SyncConflictView>> GetAsync(Guid id, CancellationToken cancellationToken);

    /// <summary>Posts the operation with the manager's override (stock below zero, over the credit limit, the phone's price).</summary>
    Task<Result<SyncConflictView>> AcceptAsync(Guid id, ResolveConflictRequest request, CancellationToken cancellationToken);

    /// <summary>Refuses the operation: nothing is posted. Notes are shown on the phone.</summary>
    Task<Result<SyncConflictView>> RejectAsync(Guid id, ResolveConflictRequest request, CancellationToken cancellationToken);
}

// ---- Offline sales (used by the billing services) -------------------------------------------------------------------

/// <summary>
/// How an offline bill from a phone is posted (docs/design/05 §5). InvoiceNo: from the phone's own series (null: a
/// manager renumbered it with the online series; OriginalNo is then kept in the notes). SeenPrices: each line's list
/// price as the phone had it, so a price changed since the last sync is not treated as a price override.
/// AllowNegativeStock: post even when the server's stock is short. ManagerAccepted: a manager accepted the conflict, so
/// the credit, price and discount checks are skipped (the sale already happened).
/// </summary>
public sealed record OfflineSale(
    Guid DeviceId,
    string SeriesCode,
    string? InvoiceNo,
    string? OriginalNo,
    DateOnly InvoiceDate,
    DateTimeOffset DeviceCreatedAt,
    IReadOnlyList<decimal?> SeenPrices,
    bool AllowNegativeStock,
    bool ManagerAccepted);
