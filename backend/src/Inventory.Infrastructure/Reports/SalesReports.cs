using System.Globalization;
using Inventory.Application.Reports;
using Inventory.Domain.Billing;
using Inventory.Infrastructure.Billing;
using Inventory.Shared.Results;
using Microsoft.EntityFrameworkCore;
using T = Inventory.Application.Reports.ReportValueTypes;

namespace Inventory.Infrastructure.Reports;

/// <summary>Sales, payments, customer and GST reports. Only issued (not cancelled) bills count towards amounts.</summary>
internal sealed partial class ReportService
{
    private enum Period
    {
        Day,
        Week,
        Month,
        Year,
    }

    private const string CancelledNote = "Cancelled bills are left out of the amounts; their count is shown.";
    private const string ProfitNote = "Gross profit = taxable value − cost of the goods sold, at the cost recorded on each bill. GST is not income.";

    private async Task<Result<ReportResult>> SalesByPeriodAsync(Run run, Period period, CancellationToken ct)
    {
        var only = run.OnlyUser;
        var defaultFrom = period switch
        {
            Period.Day => new DateOnly(run.Today.Year, run.Today.Month, 1),
            Period.Week => WeekStart(run.Today).AddDays(-7 * 11),
            Period.Month => FiscalStart(run.Today),
            _ => FiscalStart(await db.SalesInvoices.AsNoTracking().Where(i => run.Scope.Contains(i.WarehouseId) && (only == null || i.CreatedBy == only))
                .MinAsync(i => (DateOnly?)i.InvoiceDate, ct).ConfigureAwait(false) ?? run.Today),
        };
        var range = Range(run, defaultFrom);
        if (range.IsFailure)
        {
            return range.Error!;
        }

        var (from, to) = range.Value;
        var days = await db.SalesInvoices.AsNoTracking()
            .Where(i => run.Scope.Contains(i.WarehouseId) && (only == null || i.CreatedBy == only) && i.InvoiceDate >= from && i.InvoiceDate <= to)
            .GroupBy(i => new { i.InvoiceDate, i.Status })
            .Select(g => new
            {
                g.Key.InvoiceDate,
                g.Key.Status,
                Bills = g.Count(),
                Discount = g.Sum(i => i.ItemDiscountTotal + i.InvoiceDiscount),
                Taxable = g.Sum(i => i.TaxableAmount),
                Gst = g.Sum(i => i.CgstAmount + i.SgstAmount + i.IgstAmount),
                Total = g.Sum(i => i.GrandTotal),
                Due = g.Sum(i => i.AmountDue),
                Cost = g.Sum(i => i.CostTotal),
            })
            .ToListAsync(ct).ConfigureAwait(false);

        var rows = days
            .GroupBy(d => period switch
            {
                Period.Day => d.InvoiceDate,
                Period.Week => WeekStart(d.InvoiceDate),
                Period.Month => new DateOnly(d.InvoiceDate.Year, d.InvoiceDate.Month, 1),
                _ => FiscalStart(d.InvoiceDate),
            })
            .OrderBy(g => g.Key)
            .Select(g =>
            {
                var posted = g.Where(d => d.Status == InvoiceStatus.Posted).ToList();
                var taxable = posted.Sum(d => d.Taxable);
                var cost = Money(posted.Sum(d => d.Cost));
                var row = new Dictionary<string, object?>(StringComparer.Ordinal)
                {
                    ["period"] = period == Period.Day ? g.Key : PeriodLabel(period, g.Key),
                    ["bills"] = posted.Sum(d => d.Bills),
                    ["cancelled"] = g.Where(d => d.Status == InvoiceStatus.Cancelled).Sum(d => d.Bills),
                    ["discount"] = posted.Sum(d => d.Discount),
                    ["taxable"] = taxable,
                    ["gst"] = posted.Sum(d => d.Gst),
                    ["total"] = posted.Sum(d => d.Total),
                    ["due"] = posted.Sum(d => d.Due),
                };
                if (run.CanSeeCost)
                {
                    row["cost"] = cost;
                    row["profit"] = taxable - cost;
                    row["margin"] = Margin(taxable - cost, taxable);
                }

                return row;
            })
            .ToList();

        List<ReportColumn> columns =
        [
            new("period", period switch { Period.Day => "Date", Period.Week => "Week", Period.Month => "Month", _ => "Financial year" },
                period == Period.Day ? T.Date : T.Text),
            new("bills", "Bills", T.Number),
            new("cancelled", "Cancelled", T.Number),
            new("discount", "Discount", T.Money),
            new("taxable", "Taxable value", T.Money),
            new("gst", "GST", T.Money),
            new("total", "Bill total", T.Money),
            new("due", "Unpaid", T.Money),
        ];
        string[] summed = ["bills", "cancelled", "discount", "taxable", "gst", "total", "due"];
        if (run.CanSeeCost)
        {
            columns.AddRange([new("cost", "Cost", T.Money), new("profit", "Gross profit", T.Money), new("margin", "Margin", T.Percent)]);
            summed = [.. summed, "cost", "profit"];
        }

        var totals = Totals(rows, "period", summed);
        if (run.CanSeeCost)
        {
            totals["margin"] = Margin((decimal)totals["profit"]!, (decimal)totals["taxable"]!);
        }

        List<ReportFigure> summary =
        [
            new("Bill total", (decimal)totals["total"]!, T.Money),
            new("Bills", (decimal)totals["bills"]!, T.Number),
            new("GST", (decimal)totals["gst"]!, T.Money),
        ];
        if (run.CanSeeCost)
        {
            summary.Add(new("Gross profit", (decimal)totals["profit"]!, T.Money));
        }

        List<string> notes = [CancelledNote, "Bill total includes GST and round-off. Unpaid is what is still due on those bills today."];
        if (run.CanSeeCost)
        {
            notes.Add(ProfitNote);
        }

        return Build(run, columns, rows, totals, from, to, summary, notes);
    }

    private static string PeriodLabel(Period period, DateOnly start) => period switch
    {
        Period.Week => string.Create(CultureInfo.InvariantCulture, $"{start:dd MMM} – {start.AddDays(6):dd MMM yyyy}"),
        Period.Month => start.ToString("MMM yyyy", CultureInfo.InvariantCulture),
        _ => string.Create(CultureInfo.InvariantCulture, $"FY {start.Year}-{(start.Year + 1) % 100:D2}"),
    };

    /// <summary>Lines of issued bills in the period and the warehouses in scope; only <paramref name="onlyUser"/>'s bills when given.</summary>
    private IQueryable<SoldLine> SoldLines(IReadOnlyList<Guid> scope, DateOnly first, DateOnly last, Guid? onlyUser = null) =>
        from item in db.SalesInvoiceItems.AsNoTracking()
        join invoice in db.SalesInvoices.AsNoTracking() on item.InvoiceId equals invoice.Id
        where scope.Contains(invoice.WarehouseId) && invoice.Status == InvoiceStatus.Posted && invoice.InvoiceDate >= first && invoice.InvoiceDate <= last
            && (onlyUser == null || invoice.CreatedBy == onlyUser)
        select new SoldLine
        {
            ProductId = item.ProductId,
            InvoiceId = item.InvoiceId,
            InvoiceDate = invoice.InvoiceDate,
            BaseQuantity = item.BaseQuantity,
            UnitCost = item.UnitCost,
            Taxable = item.TaxableAmount,
            Gst = item.CgstAmount + item.SgstAmount + item.IgstAmount,
            Total = item.LineTotal,
        };

    private sealed class SoldLine
    {
        public Guid ProductId { get; init; }
        public Guid InvoiceId { get; init; }
        public DateOnly InvoiceDate { get; init; }
        public decimal BaseQuantity { get; init; }
        public decimal UnitCost { get; init; }
        public decimal Taxable { get; init; }
        public decimal Gst { get; init; }
        public decimal Total { get; init; }
    }

    private async Task<Result<ReportResult>> SalesByProductAsync(Run run, CancellationToken ct)
    {
        var range = Range(run, new DateOnly(run.Today.Year, run.Today.Month, 1));
        if (range.IsFailure)
        {
            return range.Error!;
        }

        var (from, to) = range.Value;
        var lines = SoldLines(run.Scope, from, to, run.OnlyUser);
        if (HasProductFilter(run.Query))
        {
            var ids = (await FilteredProductsAsync(run.Query, ct).ConfigureAwait(false)).Select(p => p.Id);
            lines = lines.Where(l => ids.Contains(l.ProductId));
        }

        var sold = await lines.GroupBy(l => l.ProductId)
            .Select(g => new
            {
                ProductId = g.Key,
                Quantity = g.Sum(l => l.BaseQuantity),
                Bills = g.Select(l => l.InvoiceId).Distinct().Count(),
                Taxable = g.Sum(l => l.Taxable),
                Gst = g.Sum(l => l.Gst),
                Total = g.Sum(l => l.Total),
                Cost = g.Sum(l => l.BaseQuantity * l.UnitCost),
            })
            .ToListAsync(ct).ConfigureAwait(false);
        var soldIds = sold.Select(s => s.ProductId).ToList();
        var products = await DescribeAsync(db.Products.AsNoTracking().Where(p => soldIds.Contains(p.Id)), ct).ConfigureAwait(false);

        var rows = sold.Where(s => products.ContainsKey(s.ProductId))
            .OrderByDescending(s => s.Total).ThenBy(s => products[s.ProductId].Name, StringComparer.CurrentCulture)
            .Select(s =>
            {
                var row = ProductRow(products[s.ProductId]);
                row["quantity"] = Quantity(s.Quantity);
                row["bills"] = s.Bills;
                row["taxable"] = s.Taxable;
                row["gst"] = s.Gst;
                row["total"] = s.Total;
                if (run.CanSeeCost)
                {
                    var cost = Money(s.Cost);
                    row["cost"] = cost;
                    row["profit"] = s.Taxable - cost;
                    row["margin"] = Margin(s.Taxable - cost, s.Taxable);
                }

                return row;
            })
            .ToList();

        var columns = ProductColumns();
        columns.AddRange([
            new("quantity", "Quantity sold", T.Quantity), new("bills", "Bills", T.Number), new("taxable", "Taxable value", T.Money),
            new("gst", "GST", T.Money), new("total", "Sales", T.Money),
        ]);
        string[] summed = ["taxable", "gst", "total"];
        if (run.CanSeeCost)
        {
            columns.AddRange([new("cost", "Cost", T.Money), new("profit", "Gross profit", T.Money), new("margin", "Margin", T.Percent)]);
            summed = [.. summed, "cost", "profit"];
        }

        var totals = Totals(rows, "product", summed);
        if (run.CanSeeCost)
        {
            totals["margin"] = Margin((decimal)totals["profit"]!, (decimal)totals["taxable"]!);
        }

        List<ReportFigure> summary = [new("Products sold", rows.Count, T.Number), new("Sales", (decimal)totals["total"]!, T.Money)];
        if (run.CanSeeCost)
        {
            summary.Add(new("Gross profit", (decimal)totals["profit"]!, T.Money));
        }

        List<string> notes = ["Quantities are in each product's base unit. Sales include GST.", CancelledNote];
        if (run.CanSeeCost)
        {
            notes.Add(ProfitNote);
        }

        return Build(run, columns, rows, totals, from, to, summary, notes);
    }

    private async Task<Result<ReportResult>> PaymentCollectionAsync(Run run, CancellationToken ct)
    {
        var range = Range(run, new DateOnly(run.Today.Year, run.Today.Month, 1));
        if (range.IsFailure)
        {
            return range.Error!;
        }

        var (from, to) = range.Value;
        var start = await time.StartOfDayAsync(from, ct).ConfigureAwait(false);
        var end = await time.StartOfDayAsync(to.AddDays(1), ct).ConfigureAwait(false);
        var branches = (await warehouses.ListAsync(ct).ConfigureAwait(false)).Select(w => w.BranchId).Distinct().ToList();
        var only = run.OnlyUser;
        var payments = await db.SalesPayments.AsNoTracking()
            .Where(p => branches.Contains(p.BranchId) && (only == null || p.CreatedBy == only) && p.PaymentDate >= start && p.PaymentDate < end)
            .Join(db.PaymentMethods.AsNoTracking(), p => p.PaymentMethodId, m => m.Id, (p, m) => new { Payment = p, Method = m.Name })
            .OrderBy(x => x.Payment.PaymentDate).ThenBy(x => x.Payment.Id)
            .Select(x => new
            {
                x.Payment.Id,
                x.Payment.ReceiptNo,
                x.Payment.PaymentDate,
                x.Payment.PaymentKind,
                x.Payment.Amount,
                x.Payment.Reference,
                x.Payment.CustomerId,
                x.Method,
                Customer = db.Customers.Where(c => c.Id == x.Payment.CustomerId).Select(c => c.Name).FirstOrDefault(),
                Invoice = db.SalesPaymentAllocations.Where(a => a.PaymentId == x.Payment.Id).OrderBy(a => a.AllocatedAt)
                    .Join(db.SalesInvoices, a => a.InvoiceId, i => i.Id, (a, i) => new { i.Id, i.InvoiceNo, i.CustomerName })
                    .FirstOrDefault(),
            })
            .ToListAsync(ct).ConfigureAwait(false);

        var rows = payments.Select(p =>
        {
            var amount = p.PaymentKind == PaymentKind.Refund ? -p.Amount : p.Amount;
            return new Dictionary<string, object?>(StringComparer.Ordinal)
            {
                ["date"] = p.PaymentDate,
                ["receipt"] = p.ReceiptNo,
                ["kind"] = p.PaymentKind switch { PaymentKind.Advance => "Advance", PaymentKind.Refund => "Refund", _ => "Receipt" },
                ["customerId"] = p.CustomerId,
                ["customer"] = p.Customer ?? p.Invoice?.CustomerName ?? "Walk-in customer",
                ["invoiceId"] = p.Invoice?.Id,
                ["invoice"] = p.Invoice?.InvoiceNo,
                ["method"] = p.Method,
                ["reference"] = p.Reference,
                ["amount"] = amount,
            };
        }).ToList();

        List<ReportColumn> columns =
        [
            new("date", "Date", T.DateTime), new("receipt", "Receipt", T.Text), new("kind", "Type", T.Text),
            new("customer", "Customer", T.Text, "customer"), new("invoice", "Bill", T.Text, "invoice"), new("method", "Method", T.Text),
            new("reference", "Reference", T.Text), new("amount", "Amount", T.Money),
        ];
        var summary = payments.GroupBy(p => p.Method).OrderBy(g => g.Key, StringComparer.CurrentCulture)
            .Select(g => new ReportFigure(g.Key, g.Sum(p => p.PaymentKind == PaymentKind.Refund ? -p.Amount : p.Amount), T.Money))
            .Prepend(new ReportFigure("Net collected", rows.Sum(r => (decimal)r["amount"]!), T.Money))
            .ToList();
        return Build(run, columns, rows, Totals(rows, "date", "amount"), from, to, summary,
            ["Refunds are shown as negative amounts. An advance is money received before a bill."]);
    }

    private async Task<Result<ReportResult>> GstSummaryAsync(Run run, CancellationToken ct)
    {
        var range = Range(run, new DateOnly(run.Today.Year, run.Today.Month, 1));
        if (range.IsFailure)
        {
            return range.Error!;
        }

        var (from, to) = range.Value;
        var (first, last) = (from, to);
        var only = run.OnlyUser;
        var groups = await (
                from item in db.SalesInvoiceItems.AsNoTracking()
                join invoice in db.SalesInvoices.AsNoTracking() on item.InvoiceId equals invoice.Id
                where run.Scope.Contains(invoice.WarehouseId) && invoice.Status == InvoiceStatus.Posted && invoice.InvoiceDate >= first && invoice.InvoiceDate <= last
                    && (only == null || invoice.CreatedBy == only)
                group new { item, invoice } by new { invoice.InvoiceType, item.GstRate, B2B = invoice.CustomerGstin != null } into g
                select new
                {
                    g.Key.InvoiceType,
                    g.Key.GstRate,
                    g.Key.B2B,
                    Bills = g.Select(x => x.invoice.Id).Distinct().Count(),
                    Taxable = g.Sum(x => x.item.TaxableAmount),
                    Cgst = g.Sum(x => x.item.CgstAmount),
                    Sgst = g.Sum(x => x.item.SgstAmount),
                    Igst = g.Sum(x => x.item.IgstAmount),
                    Total = g.Sum(x => x.item.LineTotal),
                })
            .ToListAsync(ct).ConfigureAwait(false);

        var rows = groups.Where(g => g.InvoiceType == InvoiceType.TaxInvoice)
            .OrderBy(g => g.GstRate).ThenByDescending(g => g.B2B)
            .Select(g => new Dictionary<string, object?>(StringComparer.Ordinal)
            {
                ["rate"] = g.GstRate,
                ["type"] = g.B2B ? "B2B (customer GSTIN)" : "B2C",
                ["bills"] = g.Bills,
                ["taxable"] = g.Taxable,
                ["cgst"] = g.Cgst,
                ["sgst"] = g.Sgst,
                ["igst"] = g.Igst,
                ["tax"] = g.Cgst + g.Sgst + g.Igst,
                ["total"] = g.Total,
            })
            .ToList();
        List<ReportColumn> columns =
        [
            new("rate", "GST rate", T.Percent), new("type", "Type", T.Text), new("bills", "Bills", T.Number), new("taxable", "Taxable value", T.Money),
            new("cgst", "CGST", T.Money), new("sgst", "SGST", T.Money), new("igst", "IGST", T.Money), new("tax", "Total GST", T.Money),
            new("total", "Invoice value", T.Money),
        ];
        var totals = Totals(rows, "rate", "taxable", "cgst", "sgst", "igst", "tax", "total");
        var supplies = groups.Where(g => g.InvoiceType == InvoiceType.BillOfSupply).ToList();
        List<ReportFigure> summary =
        [
            new("Taxable value", (decimal)totals["taxable"]!, T.Money),
            new("Total GST", (decimal)totals["tax"]!, T.Money),
            new("Bills of supply (no GST)", supplies.Sum(g => g.Total), T.Money),
        ];
        return Build(run, columns, rows, totals, from, to, summary,
        [
            "Tax invoices only. A bill counts once in each rate it contains, so bills do not add up across rows.",
            "B2B means the bill carries the customer's GSTIN. Check the figures with your accountant before filing GSTR-1 or GSTR-3B.",
            CancelledNote,
        ]);
    }

    private async Task<Result<ReportResult>> CustomerOutstandingAsync(Run run, CancellationToken ct)
    {
        var only = run.OnlyUser;
        var due = await db.SalesInvoices.AsNoTracking()
            .Where(i => run.Scope.Contains(i.WarehouseId) && (only == null || i.CreatedBy == only) && i.Status == InvoiceStatus.Posted && i.AmountDue > 0 && i.CustomerId != null)
            .Select(i => new { CustomerId = i.CustomerId!.Value, i.InvoiceDate, i.AmountDue })
            .ToListAsync(ct).ConfigureAwait(false);
        var ids = due.Select(d => d.CustomerId).Distinct().ToList();
        var customers = await db.Customers.AsNoTracking().Where(c => ids.Contains(c.Id))
            .Select(c => new { c.Id, c.Name, c.Phone, c.CreditLimit })
            .ToDictionaryAsync(c => c.Id, ct).ConfigureAwait(false);

        decimal Aged(IEnumerable<(int Age, decimal Amount)> bills, int min, int max) => bills.Where(b => b.Age >= min && b.Age <= max).Sum(b => b.Amount);
        var rows = due.GroupBy(d => d.CustomerId)
            .Where(g => customers.ContainsKey(g.Key))
            .Select(g =>
            {
                var customer = customers[g.Key];
                var bills = g.Select(d => (Age: run.Today.DayNumber - d.InvoiceDate.DayNumber, Amount: d.AmountDue)).ToList();
                return new Dictionary<string, object?>(StringComparer.Ordinal)
                {
                    ["customerId"] = customer.Id,
                    ["customer"] = customer.Name,
                    ["phone"] = customer.Phone,
                    ["bills"] = bills.Count,
                    ["oldest"] = g.Min(d => d.InvoiceDate),
                    ["age0"] = Aged(bills, int.MinValue, 30),
                    ["age31"] = Aged(bills, 31, 60),
                    ["age61"] = Aged(bills, 61, 90),
                    ["age91"] = Aged(bills, 91, int.MaxValue),
                    ["total"] = bills.Sum(b => b.Amount),
                    ["creditLimit"] = customer.CreditLimit,
                };
            })
            .OrderByDescending(r => (decimal)r["total"]!).ThenBy(r => (string)r["customer"]!, StringComparer.CurrentCulture)
            .ToList();
        List<ReportColumn> columns =
        [
            new("customer", "Customer", T.Text, "customer"), new("phone", "Phone", T.Text), new("bills", "Unpaid bills", T.Number),
            new("oldest", "Oldest bill", T.Date), new("age0", "0–30 days", T.Money), new("age31", "31–60 days", T.Money),
            new("age61", "61–90 days", T.Money), new("age91", "Over 90 days", T.Money), new("total", "Total due", T.Money),
            new("creditLimit", "Credit limit", T.Money),
        ];
        var totals = Totals(rows, "customer", "bills", "age0", "age31", "age61", "age91", "total");
        List<ReportFigure> summary =
        [
            new("Total due", (decimal)totals["total"]!, T.Money),
            new("Customers", rows.Count, T.Number),
            new("Over 90 days", (decimal)totals["age91"]!, T.Money),
        ];
        return Build(run, columns, rows, totals, to: run.Today, summary: summary, notes:
        [
            "Age is counted from the bill date to today. Advances not yet applied to a bill are not subtracted.",
        ]);
    }

    private async Task<Result<ReportResult>> CustomerLedgerAsync(Run run, CancellationToken ct)
    {
        if (run.Query.CustomerId is not { } customerId)
        {
            return FieldErrors.For("customerId", "Choose a customer.");
        }

        var customer = await db.Customers.AsNoTracking().Where(c => c.Id == customerId).Select(c => new { c.Id, c.Name, c.Phone })
            .FirstOrDefaultAsync(ct).ConfigureAwait(false);
        if (customer is null)
        {
            return FieldErrors.For("customerId", "This customer was not found.");
        }

        var range = Range(run, FiscalStart(run.Today));
        if (range.IsFailure)
        {
            return range.Error!;
        }

        var (from, to) = range.Value;
        var start = await time.StartOfDayAsync(from, ct).ConfigureAwait(false);
        var end = await time.StartOfDayAsync(to.AddDays(1), ct).ConfigureAwait(false);
        var entries = db.PartyLedger.AsNoTracking().Where(e => e.CustomerId == customerId);
        var opening = await entries.Where(e => e.EntryDate < start).OrderByDescending(e => e.EntryDate).ThenByDescending(e => e.Id)
            .Select(e => (decimal?)e.BalanceAfter).FirstOrDefaultAsync(ct).ConfigureAwait(false) ?? 0;
        var inRange = await entries.Where(e => e.EntryDate >= start && e.EntryDate < end).OrderBy(e => e.EntryDate).ThenBy(e => e.Id)
            .ToListAsync(ct).ConfigureAwait(false);

        var rows = inRange.Select(e => new Dictionary<string, object?>(StringComparer.Ordinal)
        {
            ["date"] = e.EntryDate,
            ["type"] = e.EntryType switch
            {
                LedgerEntryTypes.Opening => "Opening balance",
                LedgerEntryTypes.Invoice => "Bill",
                LedgerEntryTypes.InvoiceCancel => "Bill cancelled",
                LedgerEntryTypes.Receipt => "Payment received",
                LedgerEntryTypes.Refund => "Refund",
                _ => e.EntryType,
            },
            ["invoiceId"] = e.ReferenceType == BillingReferences.Invoice ? e.ReferenceId : null,
            ["reference"] = e.ReferenceNo,
            ["narration"] = e.Narration,
            ["debit"] = e.Debit,
            ["credit"] = e.Credit,
            ["balance"] = e.BalanceAfter,
        }).ToList();
        List<ReportColumn> columns =
        [
            new("date", "Date", T.DateTime), new("type", "Entry", T.Text), new("reference", "Reference", T.Text, "invoice"),
            new("narration", "Details", T.Text), new("debit", "Debit (owed)", T.Money), new("credit", "Credit (paid)", T.Money),
            new("balance", "Balance", T.Money),
        ];
        var totals = Totals(rows, "date", "debit", "credit");
        var closing = inRange.Count > 0 ? inRange[^1].BalanceAfter : opening;
        List<ReportFigure> summary =
        [
            new("Opening balance", opening, T.Money),
            new("Debits", (decimal)totals["debit"]!, T.Money),
            new("Credits", (decimal)totals["credit"]!, T.Money),
            new("Closing balance", closing, T.Money),
        ];
        var subject = customer.Phone is null ? customer.Name : $"{customer.Name} · {customer.Phone}";
        return Build(run, columns, rows, totals, from, to, summary,
            ["A positive balance is what the customer owes; a negative balance is money held for them."], subject);
    }
}
