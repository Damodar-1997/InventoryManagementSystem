using Inventory.Domain.Stock;
using Inventory.Shared.Paging;
using Inventory.Shared.Results;

namespace Inventory.Application.Stock;

// ---- Posting (the only way stock changes) -------------------------------------------------------------------------

/// <summary>One signed movement in the base unit. <see cref="UnitCost"/>: the IN cost, or a reversal's original cost.</summary>
public sealed record StockMovementRequest(
    Guid WarehouseId,
    Guid ProductId,
    Guid? BatchId,
    decimal Quantity,
    decimal? UnitCost,
    StockTxnType Type,
    Guid? EnteredUnitId = null,
    decimal? EnteredQuantity = null,
    decimal? ConversionFactor = null,
    Guid? ReferenceLineId = null,
    Guid? ReversalOfId = null);

public sealed record StockPostingRequest(
    string ReferenceType,
    Guid ReferenceId,
    string? ReferenceNo,
    string? Reason,
    DateTimeOffset OccurredAt,
    IReadOnlyList<StockMovementRequest> Movements,
    bool AllowNegative = false);

/// <summary>What a movement was posted at, in request order.</summary>
public sealed record PostedMovement(Guid TransactionId, Guid? ReferenceLineId, decimal Quantity, decimal UnitCost, decimal BalanceAfter);

/// <summary>
/// The stock posting service (docs/design/04 §1.2): the only code that writes stock balances and the stock ledger.
/// Must run inside the caller's database transaction; it locks the balance rows in a fixed order, refuses to take
/// stock below zero unless the business allows negative stock, re-averages cost on IN movements, and writes one
/// ledger row per movement. Sales, purchases and transfers (later phases) post through it too.
/// </summary>
public interface IStockPostingService
{
    Task<Result<IReadOnlyList<PostedMovement>>> PostAsync(StockPostingRequest request, CancellationToken cancellationToken);
}

/// <summary>Reference types written to stock_transactions.reference_type.</summary>
public static class StockReferenceTypes
{
    public const string StockAdjustment = "stock_adjustment";
}

// ---- Stock levels -------------------------------------------------------------------------------------------------

/// <summary>Stock list filters. Level: all (default), low, out, ok, or attention (low and out).</summary>
/// <summary>ActiveOnly leaves out inactive products (the Record stock pictures show only products that can be picked).</summary>
public sealed record StockListQuery(string? Q, Guid? WarehouseId, Guid? CategoryId, string? Level, string? Sort, int? Page, int? PageSize, bool? ActiveOnly = null);

/// <summary>One product's stock across the warehouses asked for. Cost fields are null without products.cost.view.</summary>
public sealed record StockRow(
    Guid ProductId,
    string Sku,
    string Name,
    string? CategoryName,
    string UnitCode,
    short UnitDecimals,
    string ProductStatus,
    string TrackingMode,
    decimal OnHand,
    decimal Reserved,
    decimal Available,
    decimal? MinStockLevel,
    string Level,
    decimal? AverageCost,
    decimal? StockValue,
    Guid? ImageId = null,
    Guid? CategoryId = null,
    string? Brand = null,
    string? Model = null);

public sealed record StockSummary(int ProductCount, int LowCount, int OutCount, decimal? StockValue);

public sealed record StockPositionView(
    Guid WarehouseId,
    string WarehouseName,
    Guid? BatchId,
    string? BatchNo,
    DateOnly? ExpiryDate,
    decimal OnHand,
    decimal Reserved,
    decimal Available,
    decimal? AverageCost,
    decimal? StockValue);

public sealed record ProductStockView(
    Guid ProductId,
    string Sku,
    string Name,
    Guid BaseUnitId,
    string UnitCode,
    short UnitDecimals,
    string TrackingMode,
    bool TrackExpiry,
    decimal? MinStockLevel,
    decimal OnHand,
    decimal Available,
    string Level,
    decimal? StockValue,
    IReadOnlyList<StockPositionView> Positions);

// ---- Ledger and stock card ----------------------------------------------------------------------------------------

public sealed record MovementQuery(Guid? ProductId, Guid? WarehouseId, string? Type, DateOnly? From, DateOnly? To, int? Page, int? PageSize);

public sealed record MovementView(
    Guid Id,
    DateTimeOffset OccurredAt,
    string Type,
    Guid ProductId,
    string Sku,
    string ProductName,
    Guid WarehouseId,
    string WarehouseName,
    string? BatchNo,
    decimal Quantity,
    string? EnteredUnitCode,
    decimal? EnteredQuantity,
    decimal? UnitCost,
    decimal? TotalCost,
    decimal BalanceAfter,
    decimal? RunningBalance,
    string ReferenceType,
    Guid ReferenceId,
    string? ReferenceNo,
    string? Reason,
    bool IsReversal,
    string? CreatedByName);

/// <summary>A product's movements in a period, newest first, with the running balance of the selection.</summary>
public sealed record StockCardView(
    ProductStockView Product,
    DateOnly? From,
    DateOnly? To,
    decimal Opening,
    decimal QuantityIn,
    decimal QuantityOut,
    decimal Closing,
    PagedResult<MovementView> Movements);

// ---- Batches and expiry -------------------------------------------------------------------------------------------

public sealed record BatchView(
    Guid Id,
    Guid ProductId,
    string BatchNo,
    DateOnly? MfgDate,
    DateOnly? ExpiryDate,
    decimal? Mrp,
    decimal OnHand,
    int? DaysToExpiry);

public sealed record UpdateBatchRequest(DateOnly? MfgDate, DateOnly? ExpiryDate, decimal? Mrp);

public sealed record ExpiringBatchView(
    Guid BatchId,
    string BatchNo,
    DateOnly ExpiryDate,
    int DaysToExpiry,
    Guid ProductId,
    string Sku,
    string ProductName,
    string UnitCode,
    Guid WarehouseId,
    string WarehouseName,
    decimal OnHand,
    decimal? StockValue);

// ---- Adjustments --------------------------------------------------------------------------------------------------

public sealed record AdjustmentListQuery(string? Type, string? Status, Guid? WarehouseId, DateOnly? From, DateOnly? To, string? Q, int? Page, int? PageSize);

public sealed record AdjustmentListItem(
    Guid Id,
    string AdjustmentNo,
    string Type,
    string Status,
    DateOnly AdjustmentDate,
    Guid WarehouseId,
    string WarehouseName,
    string? Reason,
    int LineCount,
    DateTimeOffset CreatedAt,
    string? CreatedByName);

public sealed record AdjustmentLineView(
    Guid Id,
    int LineNo,
    Guid ProductId,
    string Sku,
    string ProductName,
    string BaseUnitCode,
    short UnitDecimals,
    Guid? BatchId,
    string? BatchNo,
    DateOnly? ExpiryDate,
    string? EnteredUnitCode,
    decimal? EnteredQuantity,
    decimal Quantity,
    decimal? UnitCost,
    decimal? LineValue,
    decimal? SystemQty,
    decimal? CountedQty,
    decimal? Variance);

public sealed record AdjustmentView(
    Guid Id,
    string AdjustmentNo,
    string Type,
    string Status,
    DateOnly AdjustmentDate,
    Guid WarehouseId,
    string WarehouseName,
    Guid? CategoryId,
    string? CategoryName,
    string? Reason,
    DateTimeOffset? PostedAt,
    string? PostedByName,
    DateTimeOffset? CancelledAt,
    string? CancelledByName,
    string? CancelReason,
    int LineCount,
    decimal? TotalValue,
    DateTimeOffset CreatedAt,
    string? CreatedByName,
    IReadOnlyList<AdjustmentLineView> Lines);

/// <summary>
/// One line. <see cref="Quantity"/> is in <see cref="UnitId"/> (the base unit when null); positive, except for a
/// correction where the sign says which way. Batch-tracked products take <see cref="BatchId"/> (existing batch) or,
/// on IN lines, <see cref="BatchNo"/> (created when new, with its dates).
/// </summary>
public sealed record AdjustmentLineRequest(
    Guid? ProductId,
    Guid? UnitId,
    decimal? Quantity,
    decimal? UnitCost,
    Guid? BatchId,
    string? BatchNo,
    DateOnly? MfgDate,
    DateOnly? ExpiryDate);

/// <summary>A new adjustment. RequestId: a new id per form submission; sending it again returns the document already posted.</summary>
public sealed record CreateAdjustmentRequest(string? Type, Guid? WarehouseId, DateOnly? Date, string? Reason, Guid? RequestId, IReadOnlyList<AdjustmentLineRequest>? Lines);

public sealed record CancelAdjustmentRequest(string? Reason);

/// <summary>A create result: <see cref="Created"/> is false when the request id had already been posted.</summary>
public sealed record AdjustmentCreated(AdjustmentView Adjustment, bool Created);

// ---- Physical counts ----------------------------------------------------------------------------------------------

public sealed record StartCountRequest(Guid? WarehouseId, Guid? CategoryId, string? Reason, Guid? RequestId);

/// <summary>Count sheet filters. Filter: all (default), counted, uncounted, or variance.</summary>
public sealed record CountLineQuery(string? Q, string? Filter, int? Page, int? PageSize);

public sealed record CountProgress(int Lines, int Counted, int WithVariance);

public sealed record CountLinesPage(CountProgress Progress, PagedResult<AdjustmentLineView> Lines);

/// <summary>Sets what was counted for a product (and batch). A product not yet on the sheet is added. Null clears.</summary>
public sealed record CountEntry(Guid? ProductId, Guid? BatchId, decimal? CountedQty);

public sealed record UpdateCountRequest(IReadOnlyList<CountEntry>? Entries);

/// <summary>A product that moved in the counted warehouse after the count started (its variance may need a look).</summary>
public sealed record MovedDuringCount(Guid ProductId, string Sku, string ProductName, decimal Quantity);

public sealed record CountPosted(AdjustmentView Adjustment, IReadOnlyList<MovedDuringCount> MovedDuringCount);

// ---- Settings and reconciliation ----------------------------------------------------------------------------------

public sealed record InventorySettings(bool AllowNegativeStock);

public sealed record ReconciliationMismatch(
    Guid BalanceId,
    Guid ProductId,
    string Sku,
    string ProductName,
    Guid WarehouseId,
    string WarehouseName,
    string? BatchNo,
    decimal OnHand,
    decimal LedgerTotal);

public sealed record ReconciliationResult(DateTimeOffset CheckedAt, int BalancesChecked, IReadOnlyList<ReconciliationMismatch> Mismatches);

// ---- Services -----------------------------------------------------------------------------------------------------

/// <summary>Stock levels, the ledger and stock card, batches, expiry, settings and reconciliation.</summary>
public interface IStockQueryService
{
    Task<IReadOnlyList<WarehouseView>> ListWarehousesAsync(CancellationToken cancellationToken);

    Task<Result<PagedResult<StockRow>>> ListAsync(StockListQuery query, CancellationToken cancellationToken);

    /// <summary>Every product's stock matching the filters (page ignored), at most <paramref name="limit"/>, for exports.</summary>
    Task<Result<IReadOnlyList<StockRow>>> ListAllAsync(StockListQuery query, int limit, CancellationToken cancellationToken);

    Task<Result<StockSummary>> SummaryAsync(Guid? warehouseId, CancellationToken cancellationToken);

    Task<Result<ProductStockView>> GetProductAsync(Guid productId, Guid? warehouseId, CancellationToken cancellationToken);

    Task<Result<PagedResult<MovementView>>> ListMovementsAsync(MovementQuery query, CancellationToken cancellationToken);

    Task<Result<StockCardView>> GetCardAsync(Guid productId, MovementQuery query, CancellationToken cancellationToken);

    Task<Result<IReadOnlyList<BatchView>>> ListBatchesAsync(Guid productId, Guid? warehouseId, bool inStockOnly, CancellationToken cancellationToken);

    Task<Result<BatchView>> UpdateBatchAsync(Guid batchId, UpdateBatchRequest request, CancellationToken cancellationToken);

    Task<Result<IReadOnlyList<ExpiringBatchView>>> ListExpiringAsync(int? withinDays, Guid? warehouseId, CancellationToken cancellationToken);

    Task<InventorySettings> GetSettingsAsync(CancellationToken cancellationToken);

    Task<Result<InventorySettings>> UpdateSettingsAsync(InventorySettings settings, CancellationToken cancellationToken);

    /// <summary>Checks ledger = balance for every balance row of the current business.</summary>
    Task<ReconciliationResult> ReconcileAsync(CancellationToken cancellationToken);
}

public interface IStockAdjustmentService
{
    Task<Result<PagedResult<AdjustmentListItem>>> ListAsync(AdjustmentListQuery query, CancellationToken cancellationToken);

    Task<Result<AdjustmentView>> GetAsync(Guid id, CancellationToken cancellationToken);

    Task<Result<AdjustmentCreated>> CreateAsync(CreateAdjustmentRequest request, CancellationToken cancellationToken);

    Task<Result<AdjustmentView>> CancelAsync(Guid id, CancelAdjustmentRequest request, CancellationToken cancellationToken);
}

public interface IStockCountService
{
    Task<Result<AdjustmentCreated>> StartAsync(StartCountRequest request, CancellationToken cancellationToken);

    Task<Result<CountLinesPage>> ListLinesAsync(Guid id, CountLineQuery query, CancellationToken cancellationToken);

    Task<Result<CountProgress>> UpdateAsync(Guid id, UpdateCountRequest request, CancellationToken cancellationToken);

    Task<Result<CountPosted>> PostAsync(Guid id, CancellationToken cancellationToken);

    Task<Result<AdjustmentView>> DiscardAsync(Guid id, CancelAdjustmentRequest request, CancellationToken cancellationToken);
}

/// <summary>A warehouse the current user may work in.</summary>
public sealed record WarehouseView(Guid Id, string Code, string Name, Guid BranchId, string BranchName, bool IsDefault);
