using Inventory.Domain.Features;
using static Inventory.Domain.Authorization.PermissionCodes;
using F = Inventory.Domain.Features.FeatureCodes;

namespace Inventory.Domain.Authorization;

/// <summary>
/// One permission. <see cref="FeatureCode"/> null means the permission is not tied to a product feature
/// (administration), so it is never removed by feature switches.
/// </summary>
public sealed record PermissionDefinition(string Code, string? FeatureCode, string Description, bool IsPlatform = false);

/// <summary>Every permission the system knows (seeded into identity.permissions).</summary>
public static class PermissionCatalog
{
    public static IReadOnlyList<PermissionDefinition> All { get; } =
    [
        new(DashboardView, null, "See the dashboard."),
        new(UsersView, null, "See users and their roles."),
        new(UsersManage, null, "Create users, assign roles and permissions, reset staff passwords, end sessions."),
        new(SettingsView, null, "See business settings."),
        new(SettingsManage, null, "Change business profile and settings."),
        new(OrgView, null, "See branches and warehouses."),
        new(OrgManage, null, "Create and change branches and warehouses."),
        new(ReportsView, null, "Open the basic reports allowed by enabled features."),
        new(ReportsAllUsers, null, "See the sales of all users in reports and on the dashboard. Without it, only the user's own sales."),
        new(InventoryAllBranches, null, "See and sell the stock of every branch and warehouse. Without it, only the branches given to the user."),

        new(ProductsView, F.Products, "See products, categories and units."),
        new(ProductsManage, F.Products, "Create, edit and archive products."),
        new(ProductsImport, F.Products, "Import products from CSV."),
        new(ProductsCostView, F.Products, "See purchase cost and margins."),
        new(ProductsExport, F.Products, "Export the product list to Excel."),
        new(CategoriesManage, F.Products, "Manage categories."),
        new(UnitsManage, F.Products, "Manage units and conversions."),
        new(BarcodesManage, F.Barcode, "Assign and edit barcodes."),
        new(LabelsPrint, F.Barcode, "Print barcode and QR labels."),

        new(InventoryView, F.InventoryManagement, "See stock levels."),
        new(InventoryLedgerView, F.InventoryManagement, "See the stock ledger and stock card."),
        new(InventoryExport, F.InventoryManagement, "Export the stock list to Excel."),
        new(InventoryOpeningStock, F.InventoryManagement, "Enter opening stock."),
        new(InventoryStockIn, F.InventoryManagement, "Record stock received outside purchases."),
        new(InventoryStockOut, F.InventoryManagement, "Record stock issued outside sales."),
        new(InventoryAdjust, F.InventoryManagement, "Adjust stock for damage, expiry or correction."),
        new(InventoryCount, F.InventoryManagement, "Run and post physical stock counts."),
        new(InventoryBatchManage, F.BatchTracking, "Create and edit batches."),
        new(InventoryExpiryView, F.Expiry, "See expiry dates and near-expiry stock."),
        new(InventoryTransfer, F.StockTransfer, "Create and dispatch stock transfers."),
        new(InventoryTransferReceive, F.StockTransfer, "Receive stock transfers."),

        new(SuppliersView, F.Suppliers, "See suppliers and their ledger."),
        new(SuppliersManage, F.Suppliers, "Create and edit suppliers."),
        new(PurchasesView, F.Purchases, "See purchase documents."),
        new(PurchasesOrderCreate, F.Purchases, "Create purchase orders."),
        new(PurchasesOrderApprove, F.Purchases, "Approve purchase orders."),
        new(PurchasesReceiptCreate, F.Purchases, "Record goods receipts."),
        new(PurchasesBillCreate, F.Purchases, "Record supplier bills."),
        new(PurchasesCancel, F.Purchases, "Cancel purchase documents."),
        new(PurchasesReturnCreate, F.Purchases, "Create purchase returns and debit notes."),
        new(PurchasesPaymentCreate, F.Purchases, "Record supplier payments."),

        new(CustomersView, F.Customers, "See customers and their ledger."),
        new(CustomersManage, F.Customers, "Create and edit customers."),
        new(CustomersCreditLimitManage, F.Customers, "Change customer credit limits."),
        new(SalesView, F.Sales, "See invoices, orders and returns."),
        new(SalesInvoiceCreate, F.Sales, "Create sales invoices (billing)."),
        new(SalesInvoiceCancel, F.Sales, "Cancel sales invoices."),
        new(SalesInvoiceReprint, F.Sales, "Reprint invoices."),
        new(SalesPriceOverride, F.Sales, "Change the selling price while billing."),
        new(SalesDiscountAboveLimit, F.Sales, "Give a discount above the configured limit."),
        new(SalesPaymentCollect, F.Sales, "Collect customer payments."),
        new(SalesReturnCreate, F.Sales, "Accept sales returns."),
        new(SalesCreditNoteCreate, F.Sales, "Issue credit notes."),
        new(SalesQuotationManage, F.Sales, "Create quotations and proforma invoices."),
        new(SalesOrderManage, F.Sales, "Create and manage sales orders."),

        new(GstSettingsManage, F.Gst, "Change GST settings and tax rates."),
        new(ReportsGstView, F.Gst, "See GST reports."),

        new(FinanceView, F.Finance, "See accounts and money movements."),
        new(FinanceAccountsManage, F.Finance, "Manage cash and bank accounts."),
        new(FinancePaymentMethodsManage, F.Finance, "Manage payment methods."),
        new(FinanceCashOpen, F.Finance, "Open a cash session."),
        new(FinanceCashClose, F.Finance, "Close a cash session."),
        new(FinanceReceivablesView, F.Finance, "See customer receivables."),
        new(FinancePayablesView, F.Finance, "See supplier payables."),
        new(ReportsFinancialView, F.Finance, "See profit and loss and financial reports."),
        new(FinanceExpenseView, F.Expenses, "See expenses."),
        new(FinanceExpenseManage, F.Expenses, "Record and edit expenses."),
        new(FinanceIncomeManage, F.Expenses, "Record other income."),

        new(ReportsAdvancedView, F.AdvancedReports, "See advanced reports."),
        new(ReportsExport, F.AdvancedReports, "Export reports to Excel, Word or PDF."),
        new(NotificationsView, F.Notifications, "See notifications."),
        new(NotificationsSettingsManage, F.Notifications, "Change notification settings."),
        new(AuditView, F.AuditLogs, "See the audit log."),

        new(MobileUse, F.MobileApp, "Sign in to the mobile app."),
        new(DevicesManage, F.MobileApp, "Register and revoke mobile devices."),
        new(SalesOfflineCreate, F.OfflineBilling, "Bill offline on the mobile app."),
        new(SyncConflictsResolve, F.OfflineBilling, "Resolve offline sync conflicts."),

        new(PlatformTenantsView, null, "See all tenants.", IsPlatform: true),
        new(PlatformTenantsManage, null, "Create, edit, suspend and deactivate tenants.", IsPlatform: true),
        new(PlatformFeaturesManage, null, "Switch tenant features on or off.", IsPlatform: true),
        new(PlatformPlansManage, null, "Edit feature plans and the default plan.", IsPlatform: true),
        new(PlatformUsersResetPassword, null, "Reset a Tenant Admin's password.", IsPlatform: true),
        new(PlatformAuditView, null, "See the platform audit log.", IsPlatform: true),
    ];

    private static readonly Dictionary<string, PermissionDefinition> ByCode =
        All.ToDictionary(p => p.Code, StringComparer.Ordinal);

    public static bool Contains(string code) => ByCode.ContainsKey(code);

    public static PermissionDefinition Get(string code) =>
        ByCode.TryGetValue(code, out var permission)
            ? permission
            : throw new KeyNotFoundException($"Unknown permission '{code}'.");

    /// <summary>Codes of all tenant (non-platform) permissions.</summary>
    public static IReadOnlyList<string> TenantCodes { get; } = All.Where(p => !p.IsPlatform).Select(p => p.Code).ToList();

    /// <summary>Codes of all platform permissions.</summary>
    public static IReadOnlyList<string> PlatformCodes { get; } = All.Where(p => p.IsPlatform).Select(p => p.Code).ToList();

    /// <summary>True when every permission references a feature in <paramref name="graph"/> (checked by tests).</summary>
    public static bool ReferencesOnlyKnownFeatures(FeatureGraph graph)
    {
        ArgumentNullException.ThrowIfNull(graph);
        return All.All(p => p.FeatureCode is null || graph.Contains(p.FeatureCode));
    }
}
