using Inventory.Domain.Common;
using Inventory.Shared;

namespace Inventory.Domain.Stock;

/// <summary>
/// A stock adjustment document (inventory.stock_adjustments): opening stock, stock in/out, damage, expiry write-off,
/// correction or physical count. Posted documents are never edited or deleted, only cancelled, which posts reversing
/// movements. A physical count stays a draft while it is being counted.
/// </summary>
public sealed class StockAdjustment : ITenantOwned, IAuditable
{
    public const int ReasonMaxLength = 300;
    public const int MaxLines = 500;

    private readonly List<StockAdjustmentItem> _items = [];

    private StockAdjustment()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    public string AdjustmentNo { get; private set; } = null!;

    public Guid WarehouseId { get; private set; }

    public AdjustmentType Type { get; private set; }

    public AdjustmentStatus Status { get; private set; }

    public string? Reason { get; private set; }

    public DateOnly AdjustmentDate { get; private set; }

    /// <summary>Physical counts only: the category counted (with its subcategories); null for the whole warehouse.</summary>
    public Guid? CategoryId { get; private set; }

    /// <summary>Set by the client per form submission, so a double click or retry does not post twice.</summary>
    public Guid? RequestId { get; private set; }

    public DateTimeOffset? PostedAt { get; private set; }

    public Guid? PostedBy { get; private set; }

    public DateTimeOffset? CancelledAt { get; private set; }

    public Guid? CancelledBy { get; private set; }

    public string? CancelReason { get; private set; }

    public uint Version { get; private set; }

    public DateTimeOffset CreatedAt { get; private set; }

    public Guid? CreatedBy { get; private set; }

    public DateTimeOffset? UpdatedAt { get; private set; }

    public Guid? UpdatedBy { get; private set; }

    public IReadOnlyList<StockAdjustmentItem> Items => _items;

    public static StockAdjustment Create(
        string adjustmentNo, Guid warehouseId, AdjustmentType type, DateOnly date, string? reason, Guid? categoryId, Guid? requestId, DateTimeOffset now) => new()
    {
        Id = Ids.New(now),
        AdjustmentNo = adjustmentNo,
        WarehouseId = warehouseId,
        Type = type,
        Status = type == AdjustmentType.PhysicalCount ? AdjustmentStatus.Draft : AdjustmentStatus.Posted,
        AdjustmentDate = date,
        Reason = string.IsNullOrWhiteSpace(reason) ? null : reason.Trim(),
        CategoryId = categoryId,
        RequestId = requestId,
    };

    public StockAdjustmentItem AddItem(StockAdjustmentItemData data, DateTimeOffset now)
    {
        var item = StockAdjustmentItem.Create(Id, _items.Count + 1, data, now);
        _items.Add(item);
        return item;
    }

    /// <summary>
    /// A line added to an open count whose lines are not loaded (thousands of them): the caller gives the next line
    /// number and adds the item to the context.
    /// </summary>
    public StockAdjustmentItem AddLine(int lineNo, StockAdjustmentItemData data, DateTimeOffset now)
    {
        if (Status != AdjustmentStatus.Draft)
        {
            throw new InvalidOperationException("Lines can only be added to an open count.");
        }

        return StockAdjustmentItem.Create(Id, lineNo, data, now);
    }

    public void MarkPosted(Guid? by, DateTimeOffset now)
    {
        Status = AdjustmentStatus.Posted;
        PostedAt = now;
        PostedBy = by;
    }

    public void MarkCancelled(string reason, Guid? by, DateTimeOffset now)
    {
        Status = AdjustmentStatus.Cancelled;
        CancelReason = reason.Trim();
        CancelledAt = now;
        CancelledBy = by;
    }
}

/// <summary>One line of a stock adjustment (inventory.stock_adjustment_items).</summary>
public sealed class StockAdjustmentItem : ITenantOwned
{
    private StockAdjustmentItem()
    {
    }

    public Guid Id { get; private set; }

    public Guid TenantId { get; private set; }

    public Guid AdjustmentId { get; private set; }

    public int LineNo { get; private set; }

    public Guid ProductId { get; private set; }

    public Guid? BatchId { get; private set; }

    public Guid? EnteredUnitId { get; private set; }

    public decimal? EnteredQuantity { get; private set; }

    public decimal ConversionFactor { get; private set; } = 1;

    /// <summary>Physical count: the book quantity when the line was added.</summary>
    public decimal? SystemQty { get; private set; }

    /// <summary>Physical count: what was counted; null until counted.</summary>
    public decimal? CountedQty { get; private set; }

    /// <summary>Signed change in the base unit; for a count, set when it is posted.</summary>
    public decimal Quantity { get; private set; }

    /// <summary>Cost per base unit the movement used, recorded at posting.</summary>
    public decimal? UnitCost { get; private set; }

    public DateTimeOffset CreatedAt { get; private set; }

    internal static StockAdjustmentItem Create(Guid adjustmentId, int lineNo, StockAdjustmentItemData data, DateTimeOffset now) => new()
    {
        Id = Ids.New(now),
        AdjustmentId = adjustmentId,
        LineNo = lineNo,
        ProductId = data.ProductId,
        BatchId = data.BatchId,
        EnteredUnitId = data.EnteredUnitId,
        EnteredQuantity = data.EnteredQuantity,
        ConversionFactor = data.ConversionFactor,
        Quantity = data.Quantity,
        UnitCost = data.UnitCost,
        SystemQty = data.SystemQty,
        CreatedAt = now,
    };

    public void SetCounted(decimal? countedQty) => CountedQty = countedQty;

    /// <summary>The count's variance against the book quantity at count time, or null when not counted.</summary>
    public decimal? Variance => CountedQty is { } counted ? counted - (SystemQty ?? 0) : null;

    public void RecordPosting(decimal quantity, decimal unitCost)
    {
        Quantity = quantity;
        UnitCost = unitCost;
    }
}

public sealed record StockAdjustmentItemData(
    Guid ProductId,
    Guid? BatchId,
    Guid? EnteredUnitId,
    decimal? EnteredQuantity,
    decimal ConversionFactor,
    decimal Quantity,
    decimal? UnitCost,
    decimal? SystemQty);
