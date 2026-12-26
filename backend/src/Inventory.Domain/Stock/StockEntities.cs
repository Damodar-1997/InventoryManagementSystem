using Inventory.Domain.Common;
using Inventory.Shared;

namespace Inventory.Domain.Stock;

/// <summary>A batch or lot of one product (inventory.product_batches). Batches are never deleted.</summary>
public sealed class ProductBatch : ITenantOwned, IAuditable
{
    public const int BatchNoMaxLength = 50;

    private ProductBatch()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    public Guid ProductId { get; private set; }

    /// <summary>Trimmed and upper-cased, unique per product.</summary>
    public string BatchNo { get; private set; } = null!;

    public DateOnly? MfgDate { get; private set; }

    public DateOnly? ExpiryDate { get; private set; }

    public decimal? Mrp { get; private set; }

    /// <summary>Cost of the first receipt into this batch, for reference. Valuation uses the balance's average.</summary>
    public decimal? UnitCost { get; private set; }

    public DateTimeOffset CreatedAt { get; private set; }

    public Guid? CreatedBy { get; private set; }

    public DateTimeOffset? UpdatedAt { get; private set; }

    public Guid? UpdatedBy { get; private set; }

    public static string Normalize(string batchNo) => batchNo.Trim().ToUpperInvariant();

    /// <summary>Null when the batch number is usable, otherwise the reason.</summary>
    public static string? ValidateBatchNo(string? batchNo) =>
        string.IsNullOrWhiteSpace(batchNo) ? "Enter the batch number."
        : batchNo.Trim().Length > BatchNoMaxLength ? $"Use at most {BatchNoMaxLength} characters."
        : null;

    /// <summary>Null when the dates are usable, otherwise the reason (for the expiry date field).</summary>
    public static string? ValidateDates(DateOnly? mfgDate, DateOnly? expiryDate) =>
        mfgDate is { } mfg && expiryDate is { } expiry && expiry < mfg ? "The expiry date is before the manufacturing date." : null;

    public static ProductBatch Create(Guid productId, string batchNo, DateOnly? mfgDate, DateOnly? expiryDate, decimal? unitCost, DateTimeOffset now) => new()
    {
        Id = Ids.New(now),
        ProductId = productId,
        BatchNo = Normalize(batchNo),
        MfgDate = mfgDate,
        ExpiryDate = expiryDate,
        UnitCost = unitCost,
    };

    public void SetDates(DateOnly? mfgDate, DateOnly? expiryDate)
    {
        MfgDate = mfgDate;
        ExpiryDate = expiryDate;
    }

    public void SetMrp(decimal? mrp) => Mrp = mrp;
}

/// <summary>
/// Current position per (warehouse, product, batch) (inventory.stock_balances). Changed only by the stock posting
/// service, inside the same transaction as the ledger rows that explain the change, while the row is locked.
/// </summary>
public sealed class StockBalance : ITenantOwned
{
    private StockBalance()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    public Guid WarehouseId { get; private set; }

    public Guid ProductId { get; private set; }

    public Guid? BatchId { get; private set; }

    public decimal QtyOnHand { get; private set; }

    /// <summary>Held by confirmed sales orders (Phase 5).</summary>
    public decimal QtyReserved { get; private set; }

    /// <summary>Weighted average cost per base unit.</summary>
    public decimal AvgUnitCost { get; private set; }

    public DateTimeOffset? LastTxnAt { get; private set; }

    public decimal Available => QtyOnHand - QtyReserved;

    /// <summary>
    /// Applies one signed movement and returns the cost per unit it moved at. IN movements move at
    /// <paramref name="unitCost"/> (the average when null) and re-average; OUT movements move at the average, or at
    /// <paramref name="unitCost"/> when a receipt is reversed at its original cost.
    /// </summary>
    public decimal Apply(decimal quantity, decimal? unitCost, DateTimeOffset now)
    {
        if (quantity == 0)
        {
            throw new ArgumentOutOfRangeException(nameof(quantity), "A stock movement cannot be zero.");
        }

        decimal cost;
        if (quantity > 0)
        {
            cost = unitCost ?? AvgUnitCost;
            AvgUnitCost = StockMath.AverageAfterIn(QtyOnHand, AvgUnitCost, quantity, cost);
        }
        else if (unitCost is { } outCost)
        {
            cost = outCost;
            AvgUnitCost = StockMath.AverageAfterOutAtCost(QtyOnHand, AvgUnitCost, -quantity, outCost);
        }
        else
        {
            cost = AvgUnitCost;
        }

        QtyOnHand += quantity;
        LastTxnAt = now;
        return cost;
    }
}

/// <summary>
/// One movement in the append-only stock ledger (inventory.stock_transactions). Never updated or deleted: a database
/// trigger rejects it and the app role has no grant. Mistakes are corrected by a reversing movement.
/// </summary>
public sealed class StockTransaction : ITenantOwned
{
    private StockTransaction()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    public Guid WarehouseId { get; private set; }

    public Guid ProductId { get; private set; }

    public Guid? BatchId { get; private set; }

    public StockTxnType TxnType { get; private set; }

    /// <summary>Signed, in the base unit (+ in, − out).</summary>
    public decimal Quantity { get; private set; }

    public Guid? EnteredUnitId { get; private set; }

    public decimal? EnteredQuantity { get; private set; }

    public decimal? ConversionFactor { get; private set; }

    public decimal UnitCost { get; private set; }

    /// <summary>Quantity × unit cost, signed.</summary>
    public decimal TotalCost { get; private set; }

    /// <summary>Quantity on hand of this balance row after the movement.</summary>
    public decimal BalanceAfter { get; private set; }

    public string ReferenceType { get; private set; } = null!;

    public Guid ReferenceId { get; private set; }

    public Guid? ReferenceLineId { get; private set; }

    public string? ReferenceNo { get; private set; }

    public string? Reason { get; private set; }

    public Guid? ReversalOfId { get; private set; }

    /// <summary>Business time of the movement.</summary>
    public DateTimeOffset OccurredAt { get; private set; }

    public DateTimeOffset CreatedAt { get; private set; }

    public Guid CreatedBy { get; private set; }

    public static StockTransaction Create(StockTransactionData data) => new()
    {
        Id = Ids.New(data.CreatedAt),
        WarehouseId = data.WarehouseId,
        ProductId = data.ProductId,
        BatchId = data.BatchId,
        TxnType = data.TxnType,
        Quantity = data.Quantity,
        EnteredUnitId = data.EnteredUnitId,
        EnteredQuantity = data.EnteredQuantity,
        ConversionFactor = data.ConversionFactor,
        UnitCost = data.UnitCost,
        TotalCost = StockMath.LineValue(data.Quantity, data.UnitCost),
        BalanceAfter = data.BalanceAfter,
        ReferenceType = data.ReferenceType,
        ReferenceId = data.ReferenceId,
        ReferenceLineId = data.ReferenceLineId,
        ReferenceNo = data.ReferenceNo,
        Reason = data.Reason,
        ReversalOfId = data.ReversalOfId,
        OccurredAt = data.OccurredAt,
        CreatedAt = data.CreatedAt,
        CreatedBy = data.CreatedBy,
    };
}

/// <summary>Everything a ledger row records, gathered by the posting service.</summary>
public sealed record StockTransactionData(
    Guid WarehouseId,
    Guid ProductId,
    Guid? BatchId,
    StockTxnType TxnType,
    decimal Quantity,
    Guid? EnteredUnitId,
    decimal? EnteredQuantity,
    decimal? ConversionFactor,
    decimal UnitCost,
    decimal BalanceAfter,
    string ReferenceType,
    Guid ReferenceId,
    Guid? ReferenceLineId,
    string? ReferenceNo,
    string? Reason,
    Guid? ReversalOfId,
    DateTimeOffset OccurredAt,
    DateTimeOffset CreatedAt,
    Guid CreatedBy);
