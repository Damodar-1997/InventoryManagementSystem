using Inventory.Domain.Authorization;
using Inventory.Domain.Features;
using Inventory.Shared.Results;

namespace Inventory.Application.Reports;

/// <summary>Filters a report accepts; the web shows only these.</summary>
public static class ReportFilters
{
    /// <summary>From and to dates (inclusive), in the business's calendar.</summary>
    public const string Dates = "dates";

    public const string Warehouse = "warehouse";
    public const string Category = "category";

    /// <summary>A customer, required by the ledger.</summary>
    public const string Customer = "customer";

    /// <summary>A look-back window in days (fast, slow and dead stock).</summary>
    public const string Days = "days";

    /// <summary>Product name, SKU or barcode.</summary>
    public const string Search = "search";

    /// <summary>Whose sales: <see cref="ReportWho.Mine"/> or <see cref="ReportWho.Everyone"/> (reports.all_users).</summary>
    public const string Who = "who";
}

/// <summary>
/// Whose sales a report or the dashboard counts. Everyone needs reports.all_users and sales.view; anybody else always
/// gets only the bills and receipts they made themselves, whatever they ask for.
/// </summary>
public static class ReportWho
{
    public const string Mine = "mine";
    public const string Everyone = "all";
}

/// <summary>Kinds of report value, so the screen and the print format them alike.</summary>
public static class ReportValueTypes
{
    public const string Text = "text";
    public const string Date = "date";
    public const string DateTime = "datetime";

    /// <summary>A count.</summary>
    public const string Number = "number";

    /// <summary>A stock quantity in the row's unit.</summary>
    public const string Quantity = "quantity";

    public const string Money = "money";
    public const string Percent = "percent";
}

/// <summary>
/// A report and the access it needs (docs/design/07 §3.2): every listed feature must be on and the user must hold every
/// listed permission, and at least one of <see cref="AnyPermissions"/> when it lists any (the report service checks that
/// one). Declared once here; the endpoint gates and the report service both read it, and a test walks it.
/// </summary>
public sealed record ReportDefinition(
    string Code,
    string Name,
    string Group,
    string Description,
    IReadOnlyList<string> Features,
    IReadOnlyList<string> Permissions,
    IReadOnlyList<string> Filters,
    int? DefaultDays = null,
    IReadOnlyList<string>? AnyPermissions = null);

public static class ReportCodes
{
    public const string SalesDaily = "sales-daily";
    public const string SalesWeekly = "sales-weekly";
    public const string SalesMonthly = "sales-monthly";
    public const string SalesYearly = "sales-yearly";
    public const string SalesByProduct = "sales-by-product";
    public const string PaymentCollection = "payment-collection";
    public const string CustomerOutstanding = "customer-outstanding";
    public const string CustomerLedger = "customer-ledger";
    public const string StockAvailability = "stock-availability";
    public const string StockMovement = "stock-movement";
    public const string InventoryValuation = "inventory-valuation";
    public const string LowStock = "low-stock";
    public const string FastMoving = "fast-moving";
    public const string SlowMoving = "slow-moving";
    public const string DeadStock = "dead-stock";
    public const string GstSummary = "gst-summary";
}

/// <summary>
/// The reports of Phase 7 that the built modules can feed. Purchase, supplier, expense and profit-and-loss reports
/// join this list with Purchases (Phase 4) and Finance (Phase 6).
/// </summary>
public static class ReportCatalog
{
    private const string Sales = "Sales";
    private const string Customers = "Customers";
    private const string Stock = "Stock";
    private const string Performance = "Product performance";
    private const string Tax = "Tax";

    private static readonly string[] SalesAccess = [PermissionCodes.ReportsView];

    /// <summary>Whoever sees bills, or makes them (their own sales only).</summary>
    private static readonly string[] SalesPeople = [PermissionCodes.SalesView, PermissionCodes.SalesInvoiceCreate];
    private static readonly string[] StockAccess = [PermissionCodes.ReportsView, PermissionCodes.InventoryView];
    private static readonly string[] PerformanceFeatures = [FeatureCodes.AdvancedReports, FeatureCodes.Sales, FeatureCodes.InventoryManagement];
    private static readonly string[] PerformanceAccess = [PermissionCodes.ReportsView, PermissionCodes.ReportsAdvancedView, PermissionCodes.InventoryView];
    private static readonly string[] SalesFilters = [ReportFilters.Dates, ReportFilters.Warehouse, ReportFilters.Who];
    private static readonly string[] ProductFilters = [ReportFilters.Warehouse, ReportFilters.Category, ReportFilters.Search];
    private static readonly string[] VelocityFilters = [ReportFilters.Days, ReportFilters.Warehouse, ReportFilters.Category, ReportFilters.Search];

    public static IReadOnlyList<ReportDefinition> All { get; } =
    [
        new(ReportCodes.SalesDaily, "Daily sales", Sales, "Bills, tax and takings for each day.", [FeatureCodes.Sales], SalesAccess, SalesFilters,
            AnyPermissions: SalesPeople),
        new(ReportCodes.SalesWeekly, "Weekly sales", Sales, "Sales for each week, Monday to Sunday.", [FeatureCodes.Sales], SalesAccess, SalesFilters,
            AnyPermissions: SalesPeople),
        new(ReportCodes.SalesMonthly, "Monthly sales", Sales, "Sales for each month of the financial year.", [FeatureCodes.Sales], SalesAccess, SalesFilters,
            AnyPermissions: SalesPeople),
        new(ReportCodes.SalesYearly, "Yearly sales", Sales, "Sales for each financial year (April to March).", [FeatureCodes.Sales], SalesAccess, SalesFilters,
            AnyPermissions: SalesPeople),
        new(ReportCodes.SalesByProduct, "Product-wise sales", Sales, "Quantity, value and profit of each product sold.", [FeatureCodes.Sales], SalesAccess,
            [ReportFilters.Dates, ReportFilters.Warehouse, ReportFilters.Category, ReportFilters.Search, ReportFilters.Who], AnyPermissions: SalesPeople),
        new(ReportCodes.PaymentCollection, "Payment collection", Sales, "Money received and refunded, by payment method.", [FeatureCodes.Sales], SalesAccess,
            [ReportFilters.Dates, ReportFilters.Who], AnyPermissions: [.. SalesPeople, PermissionCodes.SalesPaymentCollect]),
        new(ReportCodes.CustomerOutstanding, "Customer outstanding", Customers, "Unpaid bills of each customer, by age.",
            [FeatureCodes.Customers, FeatureCodes.Sales], [PermissionCodes.ReportsView, PermissionCodes.CustomersView, PermissionCodes.SalesView],
            [ReportFilters.Warehouse, ReportFilters.Who]),
        new(ReportCodes.CustomerLedger, "Customer ledger", Customers, "A customer's account: bills, receipts and balance.",
            [FeatureCodes.Customers], [PermissionCodes.ReportsView, PermissionCodes.CustomersView], [ReportFilters.Customer, ReportFilters.Dates]),
        new(ReportCodes.StockAvailability, "Stock availability", Stock, "On hand, reserved and available stock of each product.",
            [FeatureCodes.InventoryManagement], StockAccess, ProductFilters),
        new(ReportCodes.StockMovement, "Stock movement", Stock, "Opening, in, out, sold and closing stock for a period.",
            [FeatureCodes.InventoryManagement], [.. StockAccess, PermissionCodes.InventoryLedgerView],
            [ReportFilters.Dates, ReportFilters.Warehouse, ReportFilters.Category, ReportFilters.Search]),
        new(ReportCodes.InventoryValuation, "Inventory valuation", Stock, "Value of the stock on hand at average cost.",
            [FeatureCodes.InventoryManagement], [.. StockAccess, PermissionCodes.ProductsCostView], ProductFilters),
        new(ReportCodes.LowStock, "Low stock", Stock, "Products out of stock or at or below their minimum level.",
            [FeatureCodes.InventoryManagement], StockAccess, ProductFilters),
        new(ReportCodes.FastMoving, "Fast-moving products", Performance, "Products that sell the most each day.", PerformanceFeatures, PerformanceAccess,
            VelocityFilters, DefaultDays: 30),
        new(ReportCodes.SlowMoving, "Slow-moving products", Performance, "Products that sell, but slowly.", PerformanceFeatures, PerformanceAccess,
            VelocityFilters, DefaultDays: 30),
        new(ReportCodes.DeadStock, "Dead stock", Performance, "Products in stock with no sale for a long time.", PerformanceFeatures, PerformanceAccess,
            VelocityFilters, DefaultDays: 90),
        new(ReportCodes.GstSummary, "GST summary", Tax, "Taxable value and GST by rate, B2B and B2C, for returns.",
            [FeatureCodes.Gst, FeatureCodes.Sales], [PermissionCodes.ReportsView, PermissionCodes.ReportsGstView], SalesFilters),
    ];

    public static ReportDefinition? Find(string code) => All.FirstOrDefault(r => string.Equals(r.Code, code, StringComparison.Ordinal));
}

/// <summary>Report filters from the query string; each report reads the ones it declares.</summary>
public sealed record ReportQuery(
    DateOnly? From,
    DateOnly? To,
    Guid? WarehouseId,
    Guid? CategoryId,
    Guid? CustomerId,
    int? Days,
    string? Q,
    int? Page,
    int? PageSize,
    string? Who);

/// <summary>A column: <see cref="Type"/> is one of <see cref="ReportValueTypes"/>; <see cref="Link"/> (product, customer, invoice) uses the row's <c>{link}Id</c>.</summary>
public sealed record ReportColumn(string Key, string Label, string Type, string? Link = null);

/// <summary>A headline figure above the table.</summary>
public sealed record ReportFigure(string Label, decimal Value, string Type);

/// <summary>
/// A report ready for the screen and the print: columns, one page of rows, totals over all rows, headline figures and
/// notes on how the figures are made.
/// </summary>
public sealed record ReportResult(
    string Code,
    string Name,
    DateOnly? From,
    DateOnly? To,
    int? Days,
    string? Subject,
    IReadOnlyList<ReportColumn> Columns,
    IReadOnlyList<IReadOnlyDictionary<string, object?>> Rows,
    IReadOnlyDictionary<string, object?>? Totals,
    IReadOnlyList<ReportFigure> Summary,
    IReadOnlyList<string> Notes,
    int Page,
    int PageSize,
    long TotalCount,
    DateTimeOffset GeneratedAt,
    string? Who);

public sealed record ReportInfo(string Code, string Name, string Group, string Description, IReadOnlyList<string> Filters, int? DefaultDays);

public sealed record ReportOption(Guid Id, string Name);

/// <summary>The reports this user may open, with the choices their filters offer; <see cref="CanSeeEveryone"/> offers Everyone.</summary>
public sealed record ReportCatalogView(
    IReadOnlyList<ReportInfo> Reports, IReadOnlyList<ReportOption> Warehouses, IReadOnlyList<ReportOption> Categories, bool CanSeeEveryone);

public sealed record SalesFigure(decimal Amount, int Bills);

/// <summary>Sales in one period of a trend: a day, a week (from Monday) or a month.</summary>
public sealed record SalesPeriod(DateOnly Start, string Label, decimal Amount, int Bills);

/// <summary>Sales trends for the dashboard chart: the last 14 days, 8 weeks and 6 months.</summary>
public sealed record SalesTrends(IReadOnlyList<SalesPeriod> Daily, IReadOnlyList<SalesPeriod> Weekly, IReadOnlyList<SalesPeriod> Monthly);

/// <summary>A best seller this month, with its stock. <see cref="Level"/> is ok, low or out.</summary>
public sealed record TopProduct(
    Guid ProductId, string Name, string Sku, string? Category, decimal Quantity, string UnitCode, decimal SellingPrice, decimal Amount, decimal Available, string Level);

/// <summary>A product out of stock or at or below its minimum. <see cref="Level"/> is low or out.</summary>
public sealed record StockAlert(Guid ProductId, string Name, string Sku, string UnitCode, decimal Available, decimal? MinStock, string Level);

/// <summary>Stock value of a category at average cost.</summary>
public sealed record CategoryValue(string Name, decimal Value);

/// <summary>
/// Dashboard cards. A card is null when the business lacks its feature or the user its permission, so the screen
/// shows only what the user may see. Sales figures count issued bills; the year is the financial year (from 1 April).
/// </summary>
public sealed record DashboardView(
    DateOnly Today,
    int? Products,
    int? Categories,
    decimal? AvailableStock,
    decimal? StockValue,
    int? HealthyStock,
    int? LowStock,
    int? OutOfStock,
    IReadOnlyList<StockAlert>? StockAlerts,
    IReadOnlyList<CategoryValue>? StockValueByCategory,
    SalesFigure? TodaySales,
    SalesFigure? WeekSales,
    SalesFigure? MonthSales,
    SalesFigure? YearSales,
    decimal? MonthGrossProfit,
    decimal? MonthMargin,
    decimal? CustomerDues,
    int? CustomersWithDues,
    SalesTrends? SalesTrends,
    IReadOnlyList<TopProduct>? TopProducts,
    string Who,
    bool CanSeeEveryone);

public interface IReportService
{
    Task<ReportCatalogView> CatalogAsync(CancellationToken cancellationToken);

    Task<Result<ReportResult>> RunAsync(string code, ReportQuery query, CancellationToken cancellationToken);

    /// <summary>The whole report in one go (every row, the page and page size ignored), for exports.</summary>
    Task<Result<ReportResult>> RunAllAsync(string code, ReportQuery query, CancellationToken cancellationToken);

    /// <summary>The cards; sales figures count everybody's bills or only the user's own (<see cref="ReportWho"/>).</summary>
    Task<DashboardView> DashboardAsync(string? who, CancellationToken cancellationToken);
}
