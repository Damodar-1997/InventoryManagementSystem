using Inventory.Application.Reports;
using UglyToad.PdfPig.Core;
using UglyToad.PdfPig.Writer;

namespace Inventory.Infrastructure.Exports;

/// <summary>
/// The dashboard as an A4 PDF, laid out like the screen: figure cards, the daily sales trend as a bar chart with the
/// weekly and monthly sales as tables, stock health as a coloured bar, stock value by category, best sellers and stock
/// alerts. Like the screen it shows only the parts the user may see: <see cref="DashboardView"/> leaves the rest null.
/// </summary>
internal static class DashboardPdf
{
    private readonly record struct Rgb(byte R, byte G, byte B);

    private static readonly Rgb Primary = new(0, 55, 176);
    private static readonly Rgb Success = new(21, 128, 61);
    private static readonly Rgb Warning = new(180, 83, 9);
    private static readonly Rgb Danger = new(186, 26, 26);
    private static readonly Rgb Ink = new(26, 27, 35);
    private static readonly Rgb Line = new(213, 215, 226);

    private sealed record Card(string Label, string Value, string? Detail, Rgb Tone, Rgb DetailTone);

    public static byte[] Write(DashboardView data, string business, DateTime generatedLocal, TimeZoneInfo zone)
    {
        using var builder = new PdfDocumentBuilder();
        var layout = new PdfLayout(builder, landscape: false);
        layout.Heading(business, "Dashboard",
        [
            $"Figures for {ExportText.Date(data.Today)} · the branches you work in · {(data.Who == ReportWho.Mine ? "your own sales" : "sales of all users")} · Currency: INR (₹)",
            $"Exported {ExportText.DateTime(generatedLocal)}",
        ]);

        string Count(decimal value) => ExportText.Format(value, ReportValueTypes.Number, zone);
        string Money(decimal value) => ExportText.Format(value, ReportValueTypes.Money, zone);
        string Bills(int count) => $"{Count(count)} {(count == 1 ? "bill" : "bills")}";

        var stock = new List<Card>();
        if (data.Products is { } products)
        {
            stock.Add(new("Products", Count(products), data.Categories is { } c ? $"Across {Count(c)} {(c == 1 ? "category" : "categories")}" : "Active products", Ink, Ink));
        }

        if (data.AvailableStock is { } available)
        {
            stock.Add(new("Stock available", ExportText.Format(available, ReportValueTypes.Quantity, zone), "All units added together", Ink, Success));
        }

        if (data.LowStock is { } low)
        {
            stock.Add(new("Low stock", Count(low), "At or below minimum", low > 0 ? Warning : Ink, Ink));
        }

        if (data.OutOfStock is { } outOfStock)
        {
            stock.Add(new("Out of stock", Count(outOfStock), "Nothing left to sell", outOfStock > 0 ? Danger : Ink, Ink));
        }

        if (data.StockValue is { } value)
        {
            stock.Add(new("Stock value", Money(value), "At average cost", Ink, Ink));
        }

        var sales = new List<Card>();
        if (data.TodaySales is { } today)
        {
            sales.Add(new("Today's sales", Money(today.Amount), Bills(today.Bills), Ink, Success));
        }

        if (data.WeekSales is { } week)
        {
            sales.Add(new("This week", Money(week.Amount), $"{Bills(week.Bills)} since Monday", Ink, Ink));
        }

        if (data.MonthSales is { } month)
        {
            var detail = data.MonthGrossProfit is { } profit
                ? $"Profit {Money(profit)}{(data.MonthMargin is { } margin ? $" · {ExportText.Format(margin, ReportValueTypes.Percent, zone)} margin" : "")}"
                : Bills(month.Bills);
            sales.Add(new("This month", Money(month.Amount), detail, Ink, data.MonthGrossProfit < 0 ? Danger : Success));
        }

        if (data.YearSales is { } year)
        {
            sales.Add(new("This financial year", Money(year.Amount), $"{Bills(year.Bills)} since 1 April", Primary, Ink));
        }

        if (data.CustomerDues is { } dues)
        {
            var customers = data.CustomersWithDues ?? 0;
            sales.Add(new("Pending customer payments", Money(dues), $"{Count(customers)} {(customers == 1 ? "customer" : "customers")}", dues > 0 ? Warning : Ink, Ink));
        }

        if (stock.Count == 0 && sales.Count == 0)
        {
            layout.Y -= 10;
            layout.Paragraph("Business figures appear here once you have access to sales or stock.", 9, layout.Regular, 85);
        }

        if (stock.Count > 0)
        {
            layout.Section("Stock", 60);
            Cards(layout, stock);
        }

        if (sales.Count > 0)
        {
            layout.Section("Sales", 60);
            Cards(layout, sales);
        }

        if (data.SalesTrends is { } trends)
        {
            layout.Section("Sales trend: last 14 days", 150);
            BarChart(layout, trends.Daily, zone);
            ExportColumn[] periodColumns = [new("Starting", ReportValueTypes.Text), new("Bills", ReportValueTypes.Number), new("Sales", ReportValueTypes.Money)];
            layout.Section("Sales by week (from Monday)", Keep(trends.Weekly.Count));
            PdfTables.Draw(layout, periodColumns, trends.Weekly.Select(p => new object?[] { p.Label, p.Bills, p.Amount }).ToList(), null, zone);
            layout.Section("Sales by month", Keep(trends.Monthly.Count));
            PdfTables.Draw(layout, periodColumns, trends.Monthly.Select(p => new object?[] { p.Label, p.Bills, p.Amount }).ToList(), null, zone);
        }

        if (data.HealthyStock is { } healthy && data.LowStock is { } lowCount && data.OutOfStock is { } outCount)
        {
            layout.Section("Stock health", 40);
            HealthBar(layout, healthy, lowCount, outCount, zone);
        }

        if (data.StockValueByCategory is { Count: > 0 } categories)
        {
            layout.Section("Stock value by category", Keep(categories.Count));
            PdfTables.Draw(layout, [new("Category", ReportValueTypes.Text), new("Value at average cost", ReportValueTypes.Money)],
                categories.Select(c => new object?[] { c.Name, c.Value }).ToList(), null, zone);
        }

        if (data.TopProducts is { } top)
        {
            var showStock = data.StockAlerts is not null;
            var columns = new List<ExportColumn>
            {
                new("Product", ReportValueTypes.Text), new("SKU", ReportValueTypes.Text), new("Sold", ReportValueTypes.Quantity),
                new("Unit", ReportValueTypes.Text), new("Sales", ReportValueTypes.Money),
            };
            if (showStock)
            {
                columns.Add(new("Available", ReportValueTypes.Quantity));
                columns.Add(new("Level", ReportValueTypes.Text));
            }

            layout.Section("Top-selling products this month", Keep(top.Count));
            PdfTables.Draw(layout, columns, top.Select(p =>
            {
                object?[] row = [p.Name, p.Sku, p.Quantity, p.UnitCode, p.Amount];
                return showStock ? [.. row, p.Available, Level(p.Level)] : row;
            }).ToList(), null, zone);
        }

        if (data.StockAlerts is { } alerts)
        {
            layout.Section("Stock alerts", Keep(alerts.Count));
            PdfTables.Draw(layout,
                [new("Product", ReportValueTypes.Text), new("SKU", ReportValueTypes.Text), new("Available", ReportValueTypes.Quantity),
                    new("Minimum", ReportValueTypes.Quantity), new("Unit", ReportValueTypes.Text), new("Level", ReportValueTypes.Text)],
                alerts.Select(a => new object?[] { a.Name, a.Sku, a.Available, a.MinStock, a.UnitCode, Level(a.Level) }).ToList(), null, zone);
        }

        layout.Footers($"{business} · Dashboard");
        return builder.Build();
    }

    /// <summary>Keeps a short table (up to 15 rows) with its heading on one page; a longer one starts with a few rows.</summary>
    private static double Keep(int rows) => PdfTables.Height(Math.Min(rows, 15));

    private static string Level(string level) => level switch
    {
        "out" => "Out of stock",
        "low" => "Low",
        "ok" => "OK",
        _ => level,
    };

    /// <summary>Figure cards, three to a row: label, big value, detail line.</summary>
    private static void Cards(PdfLayout layout, IReadOnlyList<Card> cards)
    {
        const int PerRow = 3;
        const double Gap = 8;
        const double Height = 52;
        var width = (layout.Usable - (Gap * (PerRow - 1))) / PerRow;
        for (var start = 0; start < cards.Count; start += PerRow)
        {
            layout.Need(Height + Gap);
            var top = layout.Y - (start == 0 ? 0 : Gap);
            for (var i = start; i < Math.Min(start + PerRow, cards.Count); i++)
            {
                var card = cards[i];
                var x = PdfLayout.Margin + ((i - start) * (width + Gap));
                var page = layout.Page;
                page.SetStrokeColor(Line.R, Line.G, Line.B);
                page.DrawRectangle(new PdfPoint(x, top - Height), width, Height, 0.8, fill: false);
                page.ResetColor();
                Colored(layout, layout.Fit(card.Label, width - 16, 7.5, layout.Regular), x + 8, top - 14, 7.5, layout.Regular, new Rgb(90, 90, 100));
                Colored(layout, layout.Fit(card.Value, width - 16, 14, layout.Bold), x + 8, top - 32, 14, layout.Bold, card.Tone);
                if (card.Detail is { } detail)
                {
                    Colored(layout, layout.Fit(detail, width - 16, 7, layout.Regular), x + 8, top - 45, 7, layout.Regular,
                        card.DetailTone == Ink ? new Rgb(90, 90, 100) : card.DetailTone);
                }
            }

            layout.Y = top - Height;
        }
    }

    /// <summary>One bar per day, the tallest the best day; the amount above each bar, the day under it.</summary>
    private static void BarChart(PdfLayout layout, IReadOnlyList<SalesPeriod> days, TimeZoneInfo zone)
    {
        const double ChartHeight = 110;
        var page = layout.Page;
        var top = layout.Y - 6;
        var baseline = top - ChartHeight;
        var max = days.Count == 0 ? 0 : days.Max(d => d.Amount);
        var slot = days.Count == 0 ? layout.Usable : layout.Usable / days.Count;
        var barWidth = slot * 0.6;
        for (var i = 0; i < days.Count; i++)
        {
            var day = days[i];
            var x = PdfLayout.Margin + (i * slot);
            var height = max <= 0 ? 0 : (double)(day.Amount / max) * (ChartHeight - 16);
            if (height > 0)
            {
                page.SetTextAndFillColor(Primary.R, Primary.G, Primary.B);
                page.SetStrokeColor(Primary.R, Primary.G, Primary.B);
                page.DrawRectangle(new PdfPoint(x + ((slot - barWidth) / 2), baseline), barWidth, Math.Max(height, 0.8), 0, fill: true);
                page.ResetColor();
                var amount = layout.Fit(Short(day.Amount, zone), slot - 1, 5.5, layout.Regular);
                Colored(layout, amount, x + ((slot - layout.Measure(amount, 5.5, layout.Regular)) / 2), baseline + height + 3, 5.5, layout.Regular, new Rgb(70, 70, 80));
            }

            var label = layout.Fit(day.Label, slot - 1, 6, layout.Regular);
            Colored(layout, label, x + ((slot - layout.Measure(label, 6, layout.Regular)) / 2), baseline - 9, 6, layout.Regular, new Rgb(90, 90, 100));
        }

        page.SetStrokeColor(159, 163, 181);
        page.DrawLine(new PdfPoint(PdfLayout.Margin, baseline), new PdfPoint(PdfLayout.Margin + layout.Usable, baseline), 0.6);
        page.ResetColor();
        var total = days.Sum(d => d.Amount);
        layout.Y = baseline - 14;
        layout.Paragraph($"Total {ExportText.Format(total, ReportValueTypes.Money, zone)} from {days.Sum(d => d.Bills)} {(days.Sum(d => d.Bills) == 1 ? "bill" : "bills")}; best day {ExportText.Format(max, ReportValueTypes.Money, zone)}.",
            7.5, layout.Regular, 85);
    }

    /// <summary>Healthy, low and out-of-stock products as one bar in green, amber and red, with the counts.</summary>
    private static void HealthBar(PdfLayout layout, int healthy, int low, int outOfStock, TimeZoneInfo zone)
    {
        var total = healthy + low + outOfStock;
        var top = layout.Y - 4;
        var x = PdfLayout.Margin;
        if (total > 0)
        {
            foreach (var (count, color) in new[] { (healthy, Success), (low, Warning), (outOfStock, Danger) })
            {
                var width = layout.Usable * count / total;
                if (width > 0)
                {
                    layout.Page.SetTextAndFillColor(color.R, color.G, color.B);
                    layout.Page.SetStrokeColor(color.R, color.G, color.B);
                    layout.Page.DrawRectangle(new PdfPoint(x, top - 10), width, 10, 0, fill: true);
                    layout.Page.ResetColor();
                    x += width;
                }
            }
        }

        layout.Y = top - 10;
        string Count(int value) => ExportText.Format(value, ReportValueTypes.Number, zone);
        layout.Paragraph($"Healthy {Count(healthy)} · Low {Count(low)} · Out of stock {Count(outOfStock)} (of {Count(total)} active products)", 8, layout.Regular, 60);
    }

    /// <summary>A compact amount for chart labels: ₹950, ₹12.5K, ₹3.2L, ₹1.1Cr.</summary>
    private static string Short(decimal amount, TimeZoneInfo zone) => amount switch
    {
        >= 10_000_000 => $"₹{amount / 10_000_000:0.#}Cr",
        >= 100_000 => $"₹{amount / 100_000:0.#}L",
        >= 1_000 => $"₹{amount / 1_000:0.#}K",
        _ => ExportText.Format(decimal.Round(amount), ReportValueTypes.Money, zone).Replace(".00", "", StringComparison.Ordinal),
    };

    private static void Colored(PdfLayout layout, string text, double x, double y, double size, PdfDocumentBuilder.AddedFont font, Rgb color)
    {
        if (text.Length == 0)
        {
            return;
        }

        layout.Page.SetTextAndFillColor(color.R, color.G, color.B);
        layout.Page.AddText(layout.Safe(text), size, new PdfPoint(x, y), font);
        layout.Page.ResetColor();
    }
}
