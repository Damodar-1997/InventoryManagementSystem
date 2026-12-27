using static Inventory.Domain.Authorization.PermissionCodes;

namespace Inventory.Domain.Authorization;

/// <summary>A built-in role and its default permissions (docs/design/03 §3.2).</summary>
public sealed record RoleDefinition(string Code, string Name, string Description, bool IsPlatform, IReadOnlySet<string> Permissions);

/// <summary>
/// The Super Admin role plus the six system roles every tenant gets. Each tenant receives its own copy of the
/// tenant roles at creation (identity.roles.tenant_id), so later edits stay local to that tenant.
/// </summary>
public static class SystemRoles
{
    public const string SuperAdmin = "SUPER_ADMIN";
    public const string TenantAdmin = "TENANT_ADMIN";
    public const string Manager = "MANAGER";
    public const string InventoryManager = "INVENTORY_MANAGER";
    public const string BillingOperator = "BILLING_OPERATOR";
    public const string Accountant = "ACCOUNTANT";
    public const string Staff = "STAFF";

    private static readonly string[] OwnerOnly = [UsersManage, SettingsManage, AuditView, GstSettingsManage, OrgManage, DevicesManage];

    public static RoleDefinition SuperAdminRole { get; } = new(
        SuperAdmin, "Super Admin", "Runs the platform: tenants, plans and feature switches.", IsPlatform: true,
        Set(PermissionCatalog.PlatformCodes));

    public static IReadOnlyList<RoleDefinition> TenantRoles { get; } =
    [
        new(TenantAdmin, "Owner (Tenant Admin)", "Full control of the business, including users and settings.", false,
            Set(PermissionCatalog.TenantCodes)),

        new(Manager, "Manager", "Runs daily operations; cannot manage users, settings or the audit log.", false,
            Set(PermissionCatalog.TenantCodes.Except(OwnerOnly))),

        new(InventoryManager, "Inventory Manager", "Products, stock, transfers and purchase receiving.", false,
            Set([
                DashboardView, ReportsView, OrgView, InventoryAllBranches,
                ProductsView, ProductsManage, ProductsImport, ProductsCostView, ProductsExport, CategoriesManage, UnitsManage, BarcodesManage, LabelsPrint,
                InventoryView, InventoryLedgerView, InventoryExport, InventoryOpeningStock, InventoryStockIn, InventoryStockOut, InventoryAdjust,
                InventoryCount, InventoryBatchManage, InventoryExpiryView, InventoryTransfer, InventoryTransferReceive,
                SuppliersView, PurchasesView, PurchasesOrderCreate, PurchasesReceiptCreate,
                NotificationsView, MobileUse,
            ])),

        new(BillingOperator, "Billing Operator", "Billing counter: invoices, payments and the cash drawer.", false,
            Set([
                DashboardView, ReportsView, ProductsView, InventoryView, InventoryAllBranches, LabelsPrint,
                CustomersView, CustomersManage,
                SalesView, SalesInvoiceCreate, SalesInvoiceReprint, SalesPaymentCollect, SalesReturnCreate, SalesQuotationManage,
                FinanceCashOpen, FinanceCashClose,
                NotificationsView, MobileUse, SalesOfflineCreate,
            ])),

        new(Accountant, "Accountant", "Money: payments, expenses, receivables, payables and financial reports.", false,
            Set([
                DashboardView, ReportsView, ReportsAllUsers, ProductsView, InventoryAllBranches,
                CustomersView, SuppliersView, SalesView, PurchasesView,
                PurchasesBillCreate, PurchasesPaymentCreate, SalesPaymentCollect, SalesCreditNoteCreate,
                ReportsGstView,
                FinanceView, FinanceAccountsManage, FinanceCashOpen, FinanceCashClose, FinanceReceivablesView, FinancePayablesView,
                ReportsFinancialView, FinanceExpenseView, FinanceExpenseManage, FinanceIncomeManage,
                ReportsAdvancedView, ReportsExport, NotificationsView,
            ])),

        new(Staff, "Staff", "Basic billing and product lookup.", false,
            Set([DashboardView, ReportsView, ProductsView, InventoryView, InventoryAllBranches, CustomersView, SalesInvoiceCreate, NotificationsView, MobileUse])),
    ];

    /// <summary>
    /// Defaults added to a role after businesses already existed. When <c>WithPermission</c> first appears in the
    /// catalogue, every business's copy of <c>Role</c> also gets <c>Permission</c> (CatalogSynchronizer), once.
    /// </summary>
    public static IReadOnlyList<(string WithPermission, string Role, string Permission)> LaterDefaults { get; } =
    [
        (ReportsAllUsers, BillingOperator, ReportsView),
        (ReportsAllUsers, Staff, ReportsView),
    ];

    public static IReadOnlyList<RoleDefinition> All { get; } = [SuperAdminRole, .. TenantRoles];

    public static RoleDefinition Get(string code) =>
        All.FirstOrDefault(r => r.Code == code) ?? throw new KeyNotFoundException($"Unknown role '{code}'.");

    private static HashSet<string> Set(IEnumerable<string> codes) => codes.ToHashSet(StringComparer.Ordinal);
}
