namespace Inventory.Domain.Stock;

/// <summary>The lower-case names stock enums have in the database and the API.</summary>
public static class StockNames
{
    private static readonly Dictionary<StockTxnType, string> TxnTypes = new()
    {
        [StockTxnType.Opening] = "opening",
        [StockTxnType.StockIn] = "stock_in",
        [StockTxnType.StockOut] = "stock_out",
        [StockTxnType.PurchaseReceipt] = "purchase_receipt",
        [StockTxnType.PurchaseReceiptCancel] = "purchase_receipt_cancel",
        [StockTxnType.PurchaseReturn] = "purchase_return",
        [StockTxnType.Sale] = "sale",
        [StockTxnType.SaleCancel] = "sale_cancel",
        [StockTxnType.SalesReturn] = "sales_return",
        [StockTxnType.Damage] = "damage",
        [StockTxnType.ExpiryWriteoff] = "expiry_writeoff",
        [StockTxnType.Correction] = "correction",
        [StockTxnType.PhysicalCount] = "physical_count",
        [StockTxnType.TransferOut] = "transfer_out",
        [StockTxnType.TransferIn] = "transfer_in",
        [StockTxnType.TransferCancel] = "transfer_cancel",
    };

    private static readonly Dictionary<AdjustmentType, string> AdjustmentTypes = new()
    {
        [AdjustmentType.Opening] = "opening",
        [AdjustmentType.StockIn] = "stock_in",
        [AdjustmentType.StockOut] = "stock_out",
        [AdjustmentType.Damage] = "damage",
        [AdjustmentType.Expiry] = "expiry",
        [AdjustmentType.Correction] = "correction",
        [AdjustmentType.PhysicalCount] = "physical_count",
    };

    /// <summary>Every txn_type, for the database CHECK constraint.</summary>
    public static IEnumerable<string> AllTxnTypes => TxnTypes.Values;

    public static IEnumerable<string> AllAdjustmentTypes => AdjustmentTypes.Values;

    public static string Of(StockTxnType value) => TxnTypes[value];

    public static string Of(AdjustmentType value) => AdjustmentTypes[value];

    public static string Of(AdjustmentStatus value) => value switch
    {
        AdjustmentStatus.Draft => "draft",
        AdjustmentStatus.Posted => "posted",
        AdjustmentStatus.Cancelled => "cancelled",
        _ => throw new ArgumentOutOfRangeException(nameof(value), value, null),
    };

    public static string Of(StockLevel value) => value switch
    {
        StockLevel.Ok => "ok",
        StockLevel.Low => "low",
        StockLevel.Out => "out",
        _ => throw new ArgumentOutOfRangeException(nameof(value), value, null),
    };

    public static StockTxnType? ParseTxnType(string? value) => Find(TxnTypes, value);

    public static AdjustmentType? ParseAdjustmentType(string? value) => Find(AdjustmentTypes, value);

    public static AdjustmentStatus? ParseAdjustmentStatus(string? value) => value?.Trim().ToUpperInvariant() switch
    {
        "DRAFT" => AdjustmentStatus.Draft,
        "POSTED" => AdjustmentStatus.Posted,
        "CANCELLED" => AdjustmentStatus.Cancelled,
        _ => null,
    };

    private static T? Find<T>(Dictionary<T, string> map, string? value)
        where T : struct, Enum
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }

        var wanted = value.Trim();
        foreach (var (key, name) in map)
        {
            if (string.Equals(name, wanted, StringComparison.OrdinalIgnoreCase))
            {
                return key;
            }
        }

        return null;
    }
}
