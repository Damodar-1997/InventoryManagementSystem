namespace Inventory.Domain.Features;

/// <summary>Stable codes of every product feature (docs/design/03 §4.1). Stored in platform.features.feature_code.</summary>
public static class FeatureCodes
{
    public const string Products = "PRODUCTS";
    public const string InventoryManagement = "INVENTORY";
    public const string Purchases = "PURCHASES";
    public const string Sales = "SALES";
    public const string Customers = "CUSTOMERS";
    public const string Suppliers = "SUPPLIERS";
    public const string Gst = "GST";
    public const string Finance = "FINANCE";
    public const string MultiBranch = "MULTI_BRANCH";
    public const string MultiWarehouse = "MULTI_WAREHOUSE";
    public const string Barcode = "BARCODE";
    public const string BatchTracking = "BATCH_TRACKING";
    public const string Expiry = "EXPIRY";
    public const string AdvancedReports = "ADVANCED_REPORTS";
    public const string Notifications = "NOTIFICATIONS";
    public const string MobileApp = "MOBILE_APP";
    public const string OfflineBilling = "OFFLINE_BILLING";
    public const string StockTransfer = "STOCK_TRANSFER";
    public const string Expenses = "EXPENSES";
    public const string AuditLogs = "AUDIT_LOGS";
    public const string TwoFactor = "TWO_FACTOR";
}
