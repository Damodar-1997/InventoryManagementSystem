using Inventory.Application.Reports;
using Inventory.Domain.Billing;
using Inventory.Domain.Catalog;
using Inventory.Domain.Stock;
using Inventory.Shared.Results;
using Microsoft.EntityFrameworkCore;
using T = Inventory.Application.Reports.ReportValueTypes;

namespace Inventory.Infrastructure.Reports;

/// <summary>Stock reports from the balances and the ledger, and product performance from issued bills.</summary>
internal sealed partial class ReportService
{
    private enum Velocity
    {
        Fast,
        Slow,
        Dead,
    }

    private const int MaxVelocityDays = 730;

    private sealed record Balance(decimal OnHand, decimal Reserved, decimal Value);

    /// <summary>On hand, reserved and value at average cost of each product, over the warehouses in scope.</summary>
    private async Task<Dictionary<Guid, Balance>> BalancesAsync(Run run, CancellationToken ct) =>
        await db.StockBalances.AsNoTracking().Where(b => run.Scope.Contains(b.WarehouseId))
            .GroupBy(b => b.ProductId)
            .Select(g => new { g.Key, OnHand = g.Sum(b => b.QtyOnHand), Reserved = g.Sum(b => b.QtyReserved), Value = g.Sum(b => b.QtyOnHand * b.AvgUnitCost) })
            .ToDictionaryAsync(x => x.Key, x => new Balance(x.OnHand, x.Reserved, x.Value), ct).ConfigureAwait(false);

    private static string LevelName(StockLevel level) => level switch
    {
        StockLevel.Out => "Out of stock",
        StockLevel.Low => "Low",
        _ => "In stock",
    };

    private async Task<Result<ReportResult>> StockAvailabilityAsync(Run run, bool lowOnly, CancellationToken ct)
    {
        var products = await DescribeAsync((await FilteredProductsAsync(run.Query, ct).ConfigureAwait(false)).Where(p => p.Status == ProductStatus.Active), ct)
            .ConfigureAwait(false);
        var balances = await BalancesAsync(run, ct).ConfigureAwait(false);
        var stock = products.Values.Select(p =>
            {
                var balance = balances.GetValueOrDefault(p.Id) ?? new Balance(0, 0, 0);
                var available = balance.OnHand - balance.Reserved;
                return (Product: p, Balance: balance, Available: available, Level: StockLevels.Of(available, p.MinStock));
            })
            .ToList();

        var counts = stock.GroupBy(s => s.Level).ToDictionary(g => g.Key, g => g.Count());
        var shown = lowOnly
            ? stock.Where(s => s.Level != StockLevel.Ok)
                .OrderBy(s => s.Level == StockLevel.Out ? 0 : 1)
                .ThenByDescending(s => (s.Product.MinStock ?? 0) - s.Available)
                .ThenBy(s => s.Product.Name, StringComparer.CurrentCulture)
            : stock.OrderBy(s => s.Product.Name, StringComparer.CurrentCulture).ThenBy(s => s.Product.Sku, StringComparer.Ordinal);
        var rows = shown.Select(s =>
        {
            var row = ProductRow(s.Product);
            if (!lowOnly)
            {
                row["onHand"] = s.Balance.OnHand;
                row["reserved"] = s.Balance.Reserved;
            }

            row["available"] = s.Available;
            row["minStock"] = s.Product.MinStock;
            if (lowOnly)
            {
                row["shortfall"] = s.Product.MinStock is { } min ? Math.Max(min - s.Available, 0) : null;
            }

            row["status"] = LevelName(s.Level);
            return row;
        }).ToList();

        var columns = ProductColumns();
        if (!lowOnly)
        {
            columns.AddRange([new("onHand", "On hand", T.Quantity), new("reserved", "Reserved", T.Quantity)]);
        }

        columns.AddRange([new("available", "Available", T.Quantity), new("minStock", "Minimum level", T.Quantity)]);
        if (lowOnly)
        {
            columns.Add(new("shortfall", "To reach minimum", T.Quantity));
        }

        columns.Add(new("status", "Status", T.Text));
        List<ReportFigure> summary =
        [
            new("Products", stock.Count, T.Number),
            new("Low", counts.GetValueOrDefault(StockLevel.Low), T.Number),
            new("Out of stock", counts.GetValueOrDefault(StockLevel.Out), T.Number),
        ];
        return Build(run, columns, rows, to: run.Today, summary: summary, notes:
        [
            "Available = on hand − reserved. Active products only; quantities are in each product's base unit.",
            "Low means at or below the minimum level set on the product.",
        ]);
    }

    private async Task<Result<ReportResult>> StockMovementAsync(Run run, CancellationToken ct)
    {
        var range = Range(run, new DateOnly(run.Today.Year, run.Today.Month, 1));
        if (range.IsFailure)
        {
            return range.Error!;
        }

        var (from, to) = range.Value;
        var start = await time.StartOfDayAsync(from, ct).ConfigureAwait(false);
        var end = await time.StartOfDayAsync(to.AddDays(1), ct).ConfigureAwait(false);
        var sales = new[] { StockTxnType.Sale, StockTxnType.SaleCancel, StockTxnType.SalesReturn };
        var ledger = db.StockTransactions.AsNoTracking().Where(t => run.Scope.Contains(t.WarehouseId) && t.OccurredAt < end);
        if (HasProductFilter(run.Query))
        {
            var ids = (await FilteredProductsAsync(run.Query, ct).ConfigureAwait(false)).Select(p => p.Id);
            ledger = ledger.Where(t => ids.Contains(t.ProductId));
        }

        var moves = await ledger.GroupBy(t => t.ProductId)
            .Select(g => new
            {
                ProductId = g.Key,
                Opening = g.Sum(t => t.OccurredAt < start ? t.Quantity : 0m),
                In = g.Sum(t => t.OccurredAt >= start && t.Quantity > 0 && !sales.Contains(t.TxnType) ? t.Quantity : 0m),
                Out = g.Sum(t => t.OccurredAt >= start && t.Quantity < 0 && !sales.Contains(t.TxnType) ? -t.Quantity : 0m),
                Sold = g.Sum(t => t.OccurredAt >= start && sales.Contains(t.TxnType) ? -t.Quantity : 0m),
            })
            .ToListAsync(ct).ConfigureAwait(false);
        var ids2 = moves.Select(m => m.ProductId).ToList();
        var products = await DescribeAsync(db.Products.AsNoTracking().Where(p => ids2.Contains(p.Id)), ct).ConfigureAwait(false);

        var rows = moves.Where(m => products.ContainsKey(m.ProductId) && (m.Opening != 0 || m.In != 0 || m.Out != 0 || m.Sold != 0))
            .OrderBy(m => products[m.ProductId].Name, StringComparer.CurrentCulture)
            .Select(m =>
            {
                var row = ProductRow(products[m.ProductId]);
                row["opening"] = m.Opening;
                row["in"] = m.In;
                row["out"] = m.Out;
                row["sold"] = m.Sold;
                row["closing"] = m.Opening + m.In - m.Out - m.Sold;
                return row;
            })
            .ToList();
        var columns = ProductColumns();
        columns.AddRange([
            new("opening", "Opening", T.Quantity), new("in", "Stock in", T.Quantity), new("out", "Stock out", T.Quantity),
            new("sold", "Sold", T.Quantity), new("closing", "Closing", T.Quantity),
        ]);
        return Build(run, columns, rows, from: from, to: to, summary: [new("Products moved", rows.Count, T.Number)], notes:
        [
            "Stock in and out cover opening stock, stock in and out, damage, expiry, corrections and counts. Sold is net of cancelled bills.",
            "Closing = opening + in − out − sold. Quantities are in each product's base unit.",
        ]);
    }

    private async Task<Result<ReportResult>> InventoryValuationAsync(Run run, CancellationToken ct)
    {
        var products = await DescribeAsync(await FilteredProductsAsync(run.Query, ct).ConfigureAwait(false), ct).ConfigureAwait(false);
        var balances = await BalancesAsync(run, ct).ConfigureAwait(false);
        var held = balances.Where(b => b.Value.OnHand != 0 && products.ContainsKey(b.Key)).ToList();
        var total = Money(held.Sum(b => b.Value.Value));
        var rows = held.OrderByDescending(b => b.Value.Value).ThenBy(b => products[b.Key].Name, StringComparer.CurrentCulture)
            .Select(b =>
            {
                var row = ProductRow(products[b.Key]);
                var value = Money(b.Value.Value);
                row["onHand"] = b.Value.OnHand;
                row["averageCost"] = decimal.Round(b.Value.Value / b.Value.OnHand, StockMath.CostDecimals, MidpointRounding.AwayFromZero);
                row["value"] = value;
                row["share"] = total == 0 ? null : decimal.Round(value / total * 100, 1, MidpointRounding.AwayFromZero);
                return row;
            })
            .ToList();
        var columns = ProductColumns();
        columns.AddRange([
            new("onHand", "On hand", T.Quantity), new("averageCost", "Average cost", T.Money), new("value", "Stock value", T.Money),
            new("share", "Share of value", T.Percent),
        ]);
        var totals = Totals(rows, "product", "value");
        return Build(run, columns, rows, totals, to: run.Today, summary: [new("Stock value", total, T.Money), new("Products held", rows.Count, T.Number)], notes:
        [
            "Valued at weighted average cost per base unit, excluding GST. Stock below zero lowers the value.",
        ]);
    }

    private async Task<Result<ReportResult>> VelocityAsync(Run run, Velocity kind, CancellationToken ct)
    {
        var days = run.Query.Days ?? run.Definition.DefaultDays ?? 30;
        if (days is < 1 or > MaxVelocityDays)
        {
            return FieldErrors.For("days", $"Choose from 1 to {MaxVelocityDays} days.");
        }

        var since = run.Today.AddDays(1 - days);
        var products = await DescribeAsync((await FilteredProductsAsync(run.Query, ct).ConfigureAwait(false)).Where(p => p.Status == ProductStatus.Active), ct)
            .ConfigureAwait(false);
        var balances = await BalancesAsync(run, ct).ConfigureAwait(false);
        var sold = await SoldLines(run.Scope, since, run.Today).GroupBy(l => l.ProductId)
            .Select(g => new { ProductId = g.Key, Quantity = g.Sum(l => l.BaseQuantity), Bills = g.Select(l => l.InvoiceId).Distinct().Count(), Total = g.Sum(l => l.Total) })
            .ToDictionaryAsync(x => x.ProductId, ct).ConfigureAwait(false);
        var lastSold = kind == Velocity.Fast
            ? []
            : await (
                    from item in db.SalesInvoiceItems.AsNoTracking()
                    join invoice in db.SalesInvoices.AsNoTracking() on item.InvoiceId equals invoice.Id
                    where run.Scope.Contains(invoice.WarehouseId) && invoice.Status == InvoiceStatus.Posted
                    group invoice.InvoiceDate by item.ProductId into g
                    select new { ProductId = g.Key, Last = g.Max() })
                .ToDictionaryAsync(x => x.ProductId, x => x.Last, ct).ConfigureAwait(false);

        var stock = products.Values.Select(p =>
            {
                var balance = balances.GetValueOrDefault(p.Id) ?? new Balance(0, 0, 0);
                var sale = sold.GetValueOrDefault(p.Id);
                var quantity = sale?.Quantity ?? 0;
                var perDay = quantity / days;
                var available = balance.OnHand - balance.Reserved;
                return new
                {
                    Product = p,
                    Available = available,
                    balance.Value,
                    Quantity = quantity,
                    PerDay = perDay,
                    Bills = sale?.Bills ?? 0,
                    Total = sale?.Total ?? 0,
                    Cover = perDay > 0 && available > 0 ? decimal.Round(available / perDay, 1, MidpointRounding.AwayFromZero) : (decimal?)null,
                    LastSold = lastSold.TryGetValue(p.Id, out var last) ? last : (DateOnly?)null,
                };
            })
            .ToList();

        var chosen = kind switch
        {
            Velocity.Fast => stock.Where(s => s.Quantity > 0).OrderByDescending(s => s.PerDay).ThenByDescending(s => s.Total),
            Velocity.Slow => stock.Where(s => s.Quantity > 0).OrderBy(s => s.PerDay).ThenByDescending(s => s.Available),
            _ => stock.Where(s => s.Available > 0 && s.Quantity <= 0)
                .OrderByDescending(s => run.CanSeeCost ? s.Value : s.Available).ThenBy(s => s.LastSold ?? DateOnly.MinValue),
        };
        var rank = 0;
        var rows = chosen.ThenBy(s => s.Product.Name, StringComparer.CurrentCulture).Select(s =>
        {
            var row = ProductRow(s.Product);
            row["rank"] = ++rank;
            row["available"] = s.Available;
            if (kind == Velocity.Dead)
            {
                row["lastSold"] = s.LastSold;
                row["daysSince"] = s.LastSold is { } last ? run.Today.DayNumber - last.DayNumber : null;
                if (run.CanSeeCost)
                {
                    row["value"] = Money(s.Value);
                }

                return row;
            }

            row["sold"] = Quantity(s.Quantity);
            row["perDay"] = decimal.Round(s.PerDay, 2, MidpointRounding.AwayFromZero);
            row["bills"] = s.Bills;
            row["total"] = s.Total;
            row["cover"] = s.Cover;
            if (kind == Velocity.Slow)
            {
                row["lastSold"] = s.LastSold;
            }

            return row;
        }).ToList();

        List<ReportColumn> columns = [new("rank", "#", T.Number), .. ProductColumns()];
        if (kind == Velocity.Dead)
        {
            columns.AddRange([new("available", "Available", T.Quantity), new("lastSold", "Last sold", T.Date), new("daysSince", "Days since", T.Number)]);
            if (run.CanSeeCost)
            {
                columns.Add(new("value", "Stock value", T.Money));
            }
        }
        else
        {
            columns.AddRange([
                new("sold", "Sold", T.Quantity), new("perDay", "Per day", T.Quantity), new("bills", "Bills", T.Number), new("total", "Sales", T.Money),
                new("available", "Available", T.Quantity), new("cover", "Days of stock", T.Number),
            ]);
            if (kind == Velocity.Slow)
            {
                columns.Add(new("lastSold", "Last sold", T.Date));
            }
        }

        List<ReportFigure> summary = [new("Products", rows.Count, T.Number)];
        if (kind == Velocity.Dead && run.CanSeeCost)
        {
            summary.Add(new("Value tied up", rows.Sum(r => (decimal)r["value"]!), T.Money));
        }

        string window = $"the last {days} days ({since:dd MMM yyyy} to {run.Today:dd MMM yyyy})";
        List<string> notes = kind == Velocity.Dead
            ? [$"Active products with stock available and no sale in {window}. \"Last sold\" looks at all bills."]
            : [$"Sales in {window}. Per day = quantity sold ÷ {days}. Days of stock = available ÷ per day."];
        notes.Add("Quantities are in each product's base unit; cancelled bills are left out.");
        return Build(run, columns, rows, from: since, to: run.Today, summary: summary, notes: notes, days: days);
    }
}
