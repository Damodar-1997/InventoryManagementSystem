namespace Inventory.Domain.Stock;

/// <summary>Ledger movement types (inventory.stock_transactions.txn_type, docs/design/04 §1.3).</summary>
public enum StockTxnType
{
    Opening,
    StockIn,
    StockOut,
    PurchaseReceipt,
    PurchaseReceiptCancel,
    PurchaseReturn,
    Sale,
    SaleCancel,
    SalesReturn,
    Damage,
    ExpiryWriteoff,
    Correction,
    PhysicalCount,
    TransferOut,
    TransferIn,
    TransferCancel,
}

/// <summary>Kinds of stock adjustment document (inventory.stock_adjustments.adjustment_type).</summary>
public enum AdjustmentType
{
    Opening,
    StockIn,
    StockOut,
    Damage,
    Expiry,
    Correction,
    PhysicalCount,
}

public enum AdjustmentStatus
{
    /// <summary>Only physical counts are drafts: lines are being counted.</summary>
    Draft,
    Posted,
    Cancelled,
}

/// <summary>Which way an adjustment type moves stock.</summary>
public enum StockDirection
{
    In,
    Out,

    /// <summary>The line's sign decides (correction, physical count).</summary>
    Either,
}

/// <summary>Pure stock arithmetic, shared by the posting service and its tests.</summary>
public static class StockMath
{
    /// <summary>Stock quantities are numeric(18,3) in the base unit.</summary>
    public const int QuantityDecimals = 3;

    /// <summary>Costs are numeric(18,4) per base unit.</summary>
    public const int CostDecimals = 4;

    public const decimal MaxQuantity = 999_999_999_999m;

    /// <summary>
    /// Weighted average cost after receiving <paramref name="inQty"/> at <paramref name="inCost"/> (docs/design/04 §1.4).
    /// When nothing (or less than nothing) was on hand, the new average is the incoming cost.
    /// </summary>
    public static decimal AverageAfterIn(decimal oldQty, decimal oldAverage, decimal inQty, decimal inCost)
    {
        if (inQty <= 0)
        {
            throw new ArgumentOutOfRangeException(nameof(inQty), "An IN movement has a positive quantity.");
        }

        if (oldQty <= 0)
        {
            return Round(inCost, CostDecimals);
        }

        return Round(((oldQty * oldAverage) + (inQty * inCost)) / (oldQty + inQty), CostDecimals);
    }

    /// <summary>
    /// Average after taking <paramref name="outQty"/> out at a cost other than the average (reversing a receipt at
    /// its original cost). Selling at the average leaves the average unchanged, so ordinary OUT movements skip this.
    /// </summary>
    public static decimal AverageAfterOutAtCost(decimal oldQty, decimal oldAverage, decimal outQty, decimal outCost)
    {
        var remaining = oldQty - outQty;
        if (remaining <= 0 || oldQty <= 0)
        {
            return oldAverage;
        }

        var value = (oldQty * oldAverage) - (outQty * outCost);
        return value <= 0 ? 0 : Round(value / remaining, CostDecimals);
    }

    /// <summary>Converts an entered quantity to the base unit, or null when the result needs more than 3 decimals.</summary>
    public static decimal? ToBase(decimal quantity, decimal conversionFactor)
    {
        var baseQty = quantity * conversionFactor;
        return Round(baseQty, QuantityDecimals) == baseQty ? baseQty : null;
    }

    public static decimal LineValue(decimal quantity, decimal unitCost) => Round(quantity * unitCost, 2);

    public static bool HasAtMostDecimals(decimal value, int decimals) => Round(value, decimals) == value;

    public static StockDirection DirectionOf(AdjustmentType type) => type switch
    {
        AdjustmentType.Opening or AdjustmentType.StockIn => StockDirection.In,
        AdjustmentType.StockOut or AdjustmentType.Damage or AdjustmentType.Expiry => StockDirection.Out,
        _ => StockDirection.Either,
    };

    public static StockTxnType TxnTypeOf(AdjustmentType type) => type switch
    {
        AdjustmentType.Opening => StockTxnType.Opening,
        AdjustmentType.StockIn => StockTxnType.StockIn,
        AdjustmentType.StockOut => StockTxnType.StockOut,
        AdjustmentType.Damage => StockTxnType.Damage,
        AdjustmentType.Expiry => StockTxnType.ExpiryWriteoff,
        AdjustmentType.Correction => StockTxnType.Correction,
        AdjustmentType.PhysicalCount => StockTxnType.PhysicalCount,
        _ => throw new ArgumentOutOfRangeException(nameof(type), type, null),
    };

    /// <summary>Opening stock and stock received take a cost per unit; everything else moves at the average cost.</summary>
    public static bool TakesCost(AdjustmentType type) => type is AdjustmentType.Opening or AdjustmentType.StockIn;

    private static decimal Round(decimal value, int decimals) => decimal.Round(value, decimals, MidpointRounding.AwayFromZero);
}

/// <summary>Stock level of a product compared with its minimum (low/out-of-stock detection).</summary>
public enum StockLevel
{
    Ok,
    Low,
    Out,
}

public static class StockLevels
{
    /// <summary>Out when nothing is available; low when at or below the minimum stock level.</summary>
    public static StockLevel Of(decimal available, decimal? minStockLevel) =>
        available <= 0 ? StockLevel.Out
        : minStockLevel is { } min && available <= min ? StockLevel.Low
        : StockLevel.Ok;
}
