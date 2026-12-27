namespace Inventory.Domain.Authorization;

/// <summary>
/// Permission codes in <c>module.resource.action</c> form (docs/design/03 §3.2, full list in docs/permissions.md).
/// Seeded into identity.permissions from <see cref="PermissionCatalog"/>.
/// </summary>
public static class PermissionCodes
{
    // Administration (always available)
    public const string DashboardView = "dashboard.view";
    public const string UsersView = "users.view";
    public const string UsersManage = "users.manage";
    public const string SettingsView = "settings.view";
    public const string SettingsManage = "settings.manage";
    public const string OrgView = "org.view";
    public const string OrgManage = "org.manage";
    public const string ReportsView = "reports.view";

    /// <summary>Reports and the dashboard may show everybody's sales (Everyone); without it only the user's own.</summary>
    public const string ReportsAllUsers = "reports.all_users";

    /// <summary>Work with the stock of every branch and warehouse; without it only the branches assigned to the user.</summary>
    public const string InventoryAllBranches = "inventory.all_branches";

    // Catalog
    public const string ProductsView = "products.view";
    public const string ProductsManage = "products.manage";
    public const string ProductsImport = "products.import";
    public const string ProductsCostView = "products.cost.view";
    public const string ProductsExport = "products.export";
    public const string CategoriesManage = "categories.manage";
    public const string UnitsManage = "units.manage";
    public const string BarcodesManage = "barcodes.manage";
    public const string LabelsPrint = "labels.print";

    // Inventory
    public const string InventoryView = "inventory.view";
    public const string InventoryLedgerView = "inventory.ledger.view";
    public const string InventoryExport = "inventory.export";
    public const string InventoryOpeningStock = "inventory.opening_stock";
    public const string InventoryStockIn = "inventory.stock_in";
    public const string InventoryStockOut = "inventory.stock_out";
    public const string InventoryAdjust = "inventory.adjust";
    public const string InventoryCount = "inventory.count";
    public const string InventoryBatchManage = "inventory.batch.manage";
    public const string InventoryExpiryView = "inventory.expiry.view";
    public const string InventoryTransfer = "inventory.transfer";
    public const string InventoryTransferReceive = "inventory.transfer.receive";

    // Purchasing
    public const string SuppliersView = "suppliers.view";
    public const string SuppliersManage = "suppliers.manage";
    public const string PurchasesView = "purchases.view";
    public const string PurchasesOrderCreate = "purchases.order.create";
    public const string PurchasesOrderApprove = "purchases.order.approve";
    public const string PurchasesReceiptCreate = "purchases.receipt.create";
    public const string PurchasesBillCreate = "purchases.bill.create";
    public const string PurchasesCancel = "purchases.cancel";
    public const string PurchasesReturnCreate = "purchases.return.create";
    public const string PurchasesPaymentCreate = "purchases.payment.create";

    // Sales
    public const string CustomersView = "customers.view";
    public const string CustomersManage = "customers.manage";
    public const string CustomersCreditLimitManage = "customers.credit_limit.manage";
    public const string SalesView = "sales.view";
    public const string SalesInvoiceCreate = "sales.invoice.create";
    public const string SalesInvoiceCancel = "sales.invoice.cancel";
    public const string SalesInvoiceReprint = "sales.invoice.reprint";
    public const string SalesPriceOverride = "sales.price.override";
    public const string SalesDiscountAboveLimit = "sales.discount.above_limit";
    public const string SalesPaymentCollect = "sales.payment.collect";
    public const string SalesReturnCreate = "sales.return.create";
    public const string SalesCreditNoteCreate = "sales.credit_note.create";
    public const string SalesQuotationManage = "sales.quotation.manage";
    public const string SalesOrderManage = "sales.order.manage";

    // Tax
    public const string GstSettingsManage = "gst.settings.manage";
    public const string ReportsGstView = "reports.gst.view";

    // Finance
    public const string FinanceView = "finance.view";
    public const string FinanceAccountsManage = "finance.accounts.manage";
    public const string FinancePaymentMethodsManage = "finance.payment_methods.manage";
    public const string FinanceCashOpen = "finance.cash.open";
    public const string FinanceCashClose = "finance.cash.close";
    public const string FinanceReceivablesView = "finance.receivables.view";
    public const string FinancePayablesView = "finance.payables.view";
    public const string ReportsFinancialView = "reports.financial.view";
    public const string FinanceExpenseView = "finance.expense.view";
    public const string FinanceExpenseManage = "finance.expense.manage";
    public const string FinanceIncomeManage = "finance.income.manage";

    // Reports, notifications, audit
    public const string ReportsAdvancedView = "reports.advanced.view";
    public const string ReportsExport = "reports.export";
    public const string NotificationsView = "notifications.view";
    public const string NotificationsSettingsManage = "notifications.settings.manage";
    public const string AuditView = "audit.view";

    // Mobile
    public const string MobileUse = "mobile.use";
    public const string DevicesManage = "devices.manage";
    public const string SalesOfflineCreate = "sales.offline.create";
    public const string SyncConflictsResolve = "sync.conflicts.resolve";

    // Platform (Super Admin only)
    public const string PlatformTenantsView = "platform.tenants.view";
    public const string PlatformTenantsManage = "platform.tenants.manage";
    public const string PlatformFeaturesManage = "platform.features.manage";
    public const string PlatformPlansManage = "platform.plans.manage";
    public const string PlatformUsersResetPassword = "platform.users.reset_password";
    public const string PlatformAuditView = "platform.audit.view";
}
