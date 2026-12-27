using System.Globalization;
using Inventory.Application.Reports;
using Inventory.Domain.Authorization;
using Inventory.Domain.Billing;
using Inventory.Domain.Catalog;
using Inventory.Domain.Features;
using Inventory.Domain.Stock;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Reports;

/// <summary>
/// Dashboard cards. Each card needs its module's feature and permission (costs, profit and stock value also
/// products.cost.view), and counts only the warehouses the user may work in. Sales cards count everybody's bills with
/// reports.all_users and sales.view (unless the user asks for their own), else only the user's own bills; a user who makes
/// bills without sales.view sees their own sales too. Purchase and supplier cards come with Purchases (Phase 4).
/// </summary>
internal sealed partial class ReportService
{
    private const int TrendDays = 14;
    private const int TrendWeeks = 8;
    private const int TrendMonths = 6;
    private const int TopProductCount = 5;
    private const int AlertCount = 5;
    private const int CategoryCount = 3;

    public async Task<DashboardView> DashboardAsync(string? who, CancellationToken cancellationToken)
    {
        var granted = await permissions.GetEffectiveAsync(cancellationToken).ConfigureAwait(false);
        var canSeeEveryone = CanSeeEveryone(granted);
        Guid? only = canSeeEveryone && !string.Equals(who?.Trim(), ReportWho.Mine, StringComparison.OrdinalIgnoreCase)
            ? null
            : context.UserId ?? Guid.Empty;
        async Task<bool> Can(string feature, params string[] needed) =>
            needed.All(granted.Contains) && await features.IsEnabledAsync(feature, cancellationToken).ConfigureAwait(false);

        var today = await time.TodayAsync(cancellationToken).ConfigureAwait(false);
        var scope = await warehouses.ScopeAsync(null, cancellationToken).ConfigureAwait(false) ?? [];
        var cost = granted.Contains(PermissionCodes.ProductsCostView);

        int? products = null, categories = null;
        if (await Can(FeatureCodes.Products, PermissionCodes.ProductsView).ConfigureAwait(false))
        {
            products = await db.Products.AsNoTracking().CountAsync(p => p.Status == ProductStatus.Active, cancellationToken).ConfigureAwait(false);
            categories = await db.Products.AsNoTracking().Where(p => p.Status == ProductStatus.Active && p.CategoryId != null)
                .Select(p => p.CategoryId).Distinct().CountAsync(cancellationToken).ConfigureAwait(false);
        }

        decimal? available = null, stockValue = null;
        int? healthy = null, low = null, outOfStock = null;
        IReadOnlyList<StockAlert>? alerts = null;
        IReadOnlyList<CategoryValue>? byCategory = null;
        Dictionary<Guid, decimal>? availableOf = null;
        if (await Can(FeatureCodes.InventoryManagement, PermissionCodes.InventoryView).ConfigureAwait(false))
        {
            var stock = await db.Products.AsNoTracking().Where(p => p.Status == ProductStatus.Active)
                .Select(p => new
                {
                    p.Id,
                    p.Name,
                    p.Sku,
                    p.MinStockLevel,
                    Unit = db.Units.Where(u => u.Id == p.BaseUnitId).Select(u => u.Code).First(),
                    Available = db.StockBalances.Where(b => b.ProductId == p.Id && scope.Contains(b.WarehouseId)).Sum(b => (decimal?)(b.QtyOnHand - b.QtyReserved)) ?? 0,
                })
                .ToListAsync(cancellationToken).ConfigureAwait(false);
            var levels = stock.Select(s => (Stock: s, Level: StockLevels.Of(s.Available, s.MinStockLevel))).ToList();
            available = stock.Sum(s => Math.Max(s.Available, 0));
            healthy = levels.Count(x => x.Level == StockLevel.Ok);
            low = levels.Count(x => x.Level == StockLevel.Low);
            outOfStock = levels.Count(x => x.Level == StockLevel.Out);
            availableOf = stock.ToDictionary(s => s.Id, s => s.Available);
            alerts = levels.Where(x => x.Level != StockLevel.Ok)
                .OrderBy(x => x.Level == StockLevel.Out ? 0 : 1)
                .ThenByDescending(x => (x.Stock.MinStockLevel ?? 0) - x.Stock.Available)
                .ThenBy(x => x.Stock.Name, StringComparer.CurrentCulture)
                .Take(AlertCount)
                .Select(x => new StockAlert(x.Stock.Id, x.Stock.Name, x.Stock.Sku, x.Stock.Unit, x.Stock.Available, x.Stock.MinStockLevel, LevelCode(x.Level)))
                .ToList();

            if (cost)
            {
                stockValue = Money(await db.StockBalances.AsNoTracking().Where(b => scope.Contains(b.WarehouseId))
                    .SumAsync(b => b.QtyOnHand * b.AvgUnitCost, cancellationToken).ConfigureAwait(false));
                var values = await db.StockBalances.AsNoTracking().Where(b => scope.Contains(b.WarehouseId))
                    .Join(db.Products, b => b.ProductId, p => p.Id, (b, p) => new { p.CategoryId, Value = b.QtyOnHand * b.AvgUnitCost })
                    .Where(x => x.CategoryId != null)
                    .GroupBy(x => x.CategoryId)
                    .Select(g => new { CategoryId = g.Key, Value = g.Sum(x => x.Value) })
                    .OrderByDescending(x => x.Value).Take(CategoryCount)
                    .ToListAsync(cancellationToken).ConfigureAwait(false);
                var names = await db.Categories.AsNoTracking().Where(c => values.Select(v => v.CategoryId).Contains(c.Id))
                    .ToDictionaryAsync(c => c.Id, c => c.Name, cancellationToken).ConfigureAwait(false);
                byCategory = values.Where(v => v.Value > 0 && names.ContainsKey(v.CategoryId!.Value))
                    .Select(v => new CategoryValue(names[v.CategoryId!.Value], Money(v.Value))).ToList();
            }
        }

        SalesFigure? todaySales = null, weekSales = null, monthSales = null, yearSales = null;
        decimal? profit = null, margin = null;
        SalesTrends? trends = null;
        IReadOnlyList<TopProduct>? top = null;
        var monthStart = new DateOnly(today.Year, today.Month, 1);
        var weekStart = WeekStart(today);
        var yearStart = FiscalStart(today);
        if (await Can(FeatureCodes.Sales, PermissionCodes.SalesView).ConfigureAwait(false)
            || await Can(FeatureCodes.Sales, PermissionCodes.SalesInvoiceCreate).ConfigureAwait(false))
        {
            DateOnly[] starts = [today.AddDays(1 - TrendDays), weekStart.AddDays(-7 * (TrendWeeks - 1)), monthStart.AddMonths(1 - TrendMonths), yearStart];
            var first = starts.Min();
            var days = await db.SalesInvoices.AsNoTracking()
                .Where(i => scope.Contains(i.WarehouseId) && (only == null || i.CreatedBy == only) && i.Status == InvoiceStatus.Posted
                    && i.InvoiceDate >= first && i.InvoiceDate <= today)
                .GroupBy(i => i.InvoiceDate)
                .Select(g => new { Date = g.Key, Amount = g.Sum(i => i.GrandTotal), Bills = g.Count(), Taxable = g.Sum(i => i.TaxableAmount), Cost = g.Sum(i => i.CostTotal) })
                .ToListAsync(cancellationToken).ConfigureAwait(false);

            SalesFigure Since(DateOnly start)
            {
                var from = days.Where(d => d.Date >= start).ToList();
                return new SalesFigure(from.Sum(d => d.Amount), from.Sum(d => d.Bills));
            }

            todaySales = Since(today);
            weekSales = Since(weekStart);
            monthSales = Since(monthStart);
            yearSales = Since(yearStart);
            if (cost)
            {
                var month = days.Where(d => d.Date >= monthStart).ToList();
                var taxable = month.Sum(d => d.Taxable);
                profit = Money(taxable - month.Sum(d => d.Cost));
                margin = Margin(profit.Value, taxable);
            }

            List<SalesPeriod> Periods(IEnumerable<DateOnly> periodStarts, Func<DateOnly, DateOnly> next, Func<DateOnly, string> label) =>
                periodStarts.Select(start =>
                {
                    var end = next(start);
                    var inPeriod = days.Where(d => d.Date >= start && d.Date < end).ToList();
                    return new SalesPeriod(start, label(start), inPeriod.Sum(d => d.Amount), inPeriod.Sum(d => d.Bills));
                }).ToList();

            trends = new SalesTrends(
                Periods(Enumerable.Range(0, TrendDays).Select(i => today.AddDays(i + 1 - TrendDays)), d => d.AddDays(1),
                    d => d.ToString("dd MMM", CultureInfo.InvariantCulture)),
                Periods(Enumerable.Range(0, TrendWeeks).Select(i => weekStart.AddDays(7 * (i + 1 - TrendWeeks))), d => d.AddDays(7),
                    d => d.ToString("dd MMM", CultureInfo.InvariantCulture)),
                Periods(Enumerable.Range(0, TrendMonths).Select(i => monthStart.AddMonths(i + 1 - TrendMonths)), d => d.AddMonths(1),
                    d => d.ToString("MMM", CultureInfo.InvariantCulture)));

            var sold = await SoldLines(scope, monthStart, today, only)
                .GroupBy(l => l.ProductId)
                .Select(g => new { ProductId = g.Key, Quantity = g.Sum(l => l.BaseQuantity), Amount = g.Sum(l => l.Total) })
                .OrderByDescending(x => x.Amount).Take(TopProductCount)
                .ToListAsync(cancellationToken).ConfigureAwait(false);
            var ids = sold.Select(s => s.ProductId).ToList();
            var info = await DescribeAsync(db.Products.AsNoTracking().Where(p => ids.Contains(p.Id)), cancellationToken).ConfigureAwait(false);
            var prices = await db.Products.AsNoTracking().Where(p => ids.Contains(p.Id)).ToDictionaryAsync(p => p.Id, p => p.SellingPrice, cancellationToken)
                .ConfigureAwait(false);
            top = sold.Where(s => info.ContainsKey(s.ProductId))
                .Select(s =>
                {
                    var p = info[s.ProductId];
                    var left = availableOf?.GetValueOrDefault(s.ProductId);
                    return new TopProduct(
                        s.ProductId, p.Name, p.Sku, p.Category, Quantity(s.Quantity), p.Unit, prices[s.ProductId], s.Amount, left ?? 0,
                        left is { } stockLeft ? LevelCode(StockLevels.Of(stockLeft, p.MinStock)) : "unknown");
                })
                .ToList();
        }

        decimal? dues = null;
        int? debtors = null;
        if (await Can(FeatureCodes.Sales, PermissionCodes.SalesView).ConfigureAwait(false)
            && await Can(FeatureCodes.Customers, PermissionCodes.CustomersView).ConfigureAwait(false))
        {
            var due = await db.SalesInvoices.AsNoTracking()
                .Where(i => scope.Contains(i.WarehouseId) && (only == null || i.CreatedBy == only) && i.Status == InvoiceStatus.Posted && i.AmountDue > 0)
                .GroupBy(_ => 1)
                .Select(g => new { Amount = g.Sum(i => i.AmountDue), Customers = g.Select(i => i.CustomerId).Distinct().Count() })
                .FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);
            dues = due?.Amount ?? 0;
            debtors = due?.Customers ?? 0;
        }

        return new DashboardView(
            today, products, categories, available, stockValue, healthy, low, outOfStock, alerts, byCategory,
            todaySales, weekSales, monthSales, yearSales, profit, margin, dues, debtors, trends, top,
            only is null ? ReportWho.Everyone : ReportWho.Mine, canSeeEveryone);
    }

    private static string LevelCode(StockLevel level) => level switch
    {
        StockLevel.Out => "out",
        StockLevel.Low => "low",
        _ => "ok",
    };
}
