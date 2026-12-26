using static Inventory.Domain.Features.FeatureCodes;

namespace Inventory.Domain.Features;

/// <summary>
/// The seeded feature catalogue and dependency rules (docs/design/03 §4.1–4.2).
/// This is the single source of truth: the database seed is generated from it.
/// </summary>
public static class FeatureCatalog
{
    private static readonly IReadOnlyList<IReadOnlyList<string>> None = [];

    /// <summary>All features in display order.</summary>
    public static IReadOnlyList<FeatureDefinition> All { get; } =
    [
        new(Products, "Product Management", "Catalog", "Products, categories, units and prices.", IsCore: true, 10, None),
        new(Barcode, "Barcode and QR Code", "Catalog", "Barcode scanning and label printing.", false, 20, [[Products]]),
        new(InventoryManagement, "Inventory Management", "Inventory", "Stock ledger, opening stock, adjustments and counts.", false, 30, [[Products]]),
        new(BatchTracking, "Batch Tracking", "Inventory", "Track stock by batch or lot.", false, 40, [[InventoryManagement]]),
        new(Expiry, "Expiry Management", "Inventory", "Expiry dates on batches and expiry alerts.", false, 50, [[BatchTracking]]),
        new(StockTransfer, "Stock Transfers", "Inventory", "Move stock between warehouses or branches.", false, 60, [[InventoryManagement], [MultiWarehouse, MultiBranch]]),
        new(Suppliers, "Supplier Management", "Purchasing", "Suppliers and supplier ledger.", false, 70, None),
        new(Purchases, "Purchase Management", "Purchasing", "Purchase orders, goods receipts, bills and payments.", false, 80, [[Products], [Suppliers]]),
        new(Customers, "Customer Management", "Sales", "Customers, credit limits and customer ledger.", false, 90, None),
        new(Sales, "Sales and Billing", "Sales", "Billing, invoices, payments and returns.", false, 100, [[Products]]),
        new(Gst, "GST Billing", "Tax", "GST tax invoices and GST reports.", false, 110, [[Sales, Purchases]]),
        new(Finance, "Financial Management", "Finance", "Cash and bank accounts, cash sessions, receivables and payables.", false, 120, [[Sales, Purchases]]),
        new(Expenses, "Expense Management", "Finance", "Expenses and other income.", false, 130, None),
        new(MultiBranch, "Multiple Branches", "Organisation", "More than one branch.", false, 140, None),
        new(MultiWarehouse, "Multiple Warehouses", "Organisation", "More than one warehouse per branch.", false, 150, [[InventoryManagement]]),
        new(AdvancedReports, "Advanced Reports", "Reports", "Analytical reports beyond the basic set.", false, 160, [[InventoryManagement, Sales]]),
        new(Notifications, "Notifications", "System", "In-app notifications and alerts.", false, 170, None),
        new(AuditLogs, "Audit Logs", "System", "Audit log viewer. Audit recording itself is always on.", false, 180, None),
        new(TwoFactor, "Two-Factor Sign-in", "System", "Users can add an authenticator app code to their sign-in. Turning it off stops new set-ups only: users who set it up keep entering a code.", false, 185, None),
        new(MobileApp, "Mobile Application", "Mobile", "Use the Android/iOS app.", false, 190, [[Products]]),
        new(OfflineBilling, "Offline Billing", "Mobile", "Bill on the mobile app without internet and sync later.", false, 200, [[MobileApp], [Sales]]),
    ];

    /// <summary>Validated dependency graph over <see cref="All"/>.</summary>
    public static FeatureGraph Graph { get; } = new(All);
}
