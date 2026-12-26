using System.Globalization;
using System.Text.Json;
using Inventory.Application.Abstractions;
using Inventory.Application.Billing;
using Inventory.Application.Features;
using Inventory.Domain.Billing;
using Inventory.Domain.Features;
using Inventory.Domain.Tenancy;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Billing;

/// <summary>Reference types written by billing to the stock ledger, money movements and the customer ledger.</summary>
internal static class BillingReferences
{
    public const string Invoice = "sales_invoice";
    public const string Payment = "sales_payment";
    public const string InvoiceNumberCode = "INV";
    public const string ReceiptNumberCode = "RCT";
}

/// <summary>Sales settings in platform.tenant_settings under one JSON key.</summary>
internal sealed class SalesSettingsStore(InventoryDbContext db, ITenantContext context, IClock clock)
{
    public const string Key = "sales.billing";
    public static readonly SalesSettings Defaults = new(RoundOff: true, DiscountLimitPercent: 10, AllowPriceEdit: false);
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public async Task<SalesSettings> GetAsync(CancellationToken ct)
    {
        var tenantId = context.TenantId;
        var value = await db.TenantSettingSet.AsNoTracking().Where(s => s.TenantId == tenantId && s.Key == Key)
            .Select(s => s.Value).FirstOrDefaultAsync(ct).ConfigureAwait(false);
        if (value is null)
        {
            return Defaults;
        }

        try
        {
            return JsonSerializer.Deserialize<SalesSettings>(value, Json) ?? Defaults;
        }
        catch (JsonException)
        {
            return Defaults;
        }
    }

    /// <summary>Adds or changes the settings (saved by the caller).</summary>
    public async Task SetAsync(SalesSettings settings, CancellationToken ct)
    {
        var tenantId = context.TenantId ?? throw new InvalidOperationException("Settings need a tenant context.");
        var json = JsonSerializer.Serialize(settings, Json);
        var row = await db.TenantSettingSet.FirstOrDefaultAsync(s => s.TenantId == tenantId && s.Key == Key, ct).ConfigureAwait(false);
        if (row is null)
        {
            db.TenantSettingSet.Add(TenantSetting.Create(tenantId, Key, json, context.UserId, clock.UtcNow));
        }
        else
        {
            row.Update(json, context.UserId, clock.UtcNow);
        }
    }
}

/// <summary>
/// Row locks for billing, always taken in the same order (customer → invoices → payments → stock → money accounts),
/// so concurrent sales, collections and cancellations wait for each other instead of deadlocking or double-counting.
/// RLS limits every lock to the current tenant's rows.
/// </summary>
internal sealed class BillingLocks(InventoryDbContext db)
{
    public async Task<Customer?> CustomerAsync(Guid id, CancellationToken ct)
    {
        await db.Database.ExecuteSqlAsync($"SELECT 1 FROM sales.customers WHERE id = {id} FOR UPDATE", ct).ConfigureAwait(false);
        var tracked = db.Customers.Local.FirstOrDefault(c => c.Id == id);
        if (tracked is not null)
        {
            await db.Entry(tracked).ReloadAsync(ct).ConfigureAwait(false);
            return tracked;
        }

        return await db.Customers.FirstOrDefaultAsync(c => c.Id == id, ct).ConfigureAwait(false);
    }

    public async Task<List<SalesInvoice>> InvoicesAsync(Guid[] ids, CancellationToken ct)
    {
        if (ids.Length == 0)
        {
            return [];
        }

        await db.Database.ExecuteSqlAsync($"SELECT 1 FROM sales.sales_invoices WHERE id = ANY({ids}) ORDER BY id FOR UPDATE", ct).ConfigureAwait(false);
        return await db.SalesInvoices.Where(i => ids.Contains(i.Id)).ToListAsync(ct).ConfigureAwait(false);
    }

    /// <summary>Locks and loads the customer's payments that still have credit to use, oldest first.</summary>
    public async Task<List<SalesPayment>> UnusedCreditAsync(Guid customerId, CancellationToken ct)
    {
        await db.Database.ExecuteSqlAsync(
            $"SELECT 1 FROM sales.sales_payments WHERE customer_id = {customerId} AND unallocated_amount > 0 ORDER BY id FOR UPDATE", ct).ConfigureAwait(false);
        return await db.SalesPayments.Include(p => p.Allocations).Where(p => p.CustomerId == customerId && p.UnallocatedAmount > 0)
            .OrderBy(p => p.PaymentDate).ThenBy(p => p.Id).ToListAsync(ct).ConfigureAwait(false);
    }

    public async Task<List<SalesPayment>> PaymentsAsync(Guid[] ids, CancellationToken ct)
    {
        if (ids.Length == 0)
        {
            return [];
        }

        await db.Database.ExecuteSqlAsync($"SELECT 1 FROM sales.sales_payments WHERE id = ANY({ids}) ORDER BY id FOR UPDATE", ct).ConfigureAwait(false);
        return await db.SalesPayments.Include(p => p.Allocations).Where(p => ids.Contains(p.Id)).ToListAsync(ct).ConfigureAwait(false);
    }
}

/// <summary>
/// Money movements of one operation: a payment_transactions row per movement, and the account balances moved at the
/// end with one SQL increment per account (in id order), never by overwriting a balance read earlier.
/// </summary>
internal sealed class MoneyBook(InventoryDbContext db, ITenantContext context, IClock clock)
{
    private readonly SortedDictionary<Guid, decimal> _deltas = [];

    public void Record(Guid accountId, bool moneyIn, decimal amount, string category, Guid methodId, string referenceType, Guid referenceId, string? referenceNo, Guid? reversalOfId = null)
    {
        db.PaymentTransactions.Add(PaymentTransaction.Create(
            accountId, moneyIn, amount, category, methodId, referenceType, referenceId, referenceNo, reversalOfId, context.UserId, clock.UtcNow));
        _deltas[accountId] = _deltas.GetValueOrDefault(accountId) + (moneyIn ? amount : -amount);
    }

    public async Task ApplyAsync(CancellationToken ct)
    {
        foreach (var (accountId, delta) in _deltas.Where(d => d.Value != 0))
        {
            await db.Database.ExecuteSqlAsync(
                $"UPDATE finance.money_accounts SET current_balance = current_balance + {delta}, updated_at = {clock.UtcNow} WHERE id = {accountId}", ct)
                .ConfigureAwait(false);
        }

        _deltas.Clear();
    }
}

/// <summary>How the business taxes a sale: tax invoice for a regular GST registration with GST on, else bill of supply.</summary>
internal sealed record SaleTaxContext(bool ChargeTax, InvoiceType InvoiceType, string? SellerStateCode);

internal sealed class SaleTax(InventoryDbContext db, IFeatureGate features, ITenantContext context)
{
    public async Task<SaleTaxContext> ForBranchAsync(Guid branchId, CancellationToken ct)
    {
        var tenantId = context.TenantId;
        var tenant = await db.TenantSet.AsNoTracking().Where(t => t.Id == tenantId).Select(t => new { t.GstScheme, t.StateCode })
            .FirstAsync(ct).ConfigureAwait(false);
        var branchState = await db.BranchSet.AsNoTracking().Where(b => b.Id == branchId).Select(b => b.StateCode).FirstOrDefaultAsync(ct).ConfigureAwait(false);
        var gstOn = await features.IsEnabledAsync(FeatureCodes.Gst, ct).ConfigureAwait(false);
        var charge = gstOn && tenant.GstScheme == GstScheme.Regular;
        return new SaleTaxContext(charge, charge ? InvoiceType.TaxInvoice : InvoiceType.BillOfSupply, branchState ?? tenant.StateCode);
    }
}

/// <summary>Builds invoice views (screen and print) from the stored invoice: never recomputed.</summary>
internal sealed class InvoiceViews(InventoryDbContext db)
{
    public async Task<InvoiceView?> BuildAsync(Guid id, bool canCancel, CancellationToken ct)
    {
        var invoice = await db.SalesInvoices.AsNoTracking().Include(i => i.Items).FirstOrDefaultAsync(i => i.Id == id, ct).ConfigureAwait(false);
        if (invoice is null)
        {
            return null;
        }

        var tenantId = invoice.TenantId;
        var tenant = await db.TenantSet.AsNoTracking().FirstAsync(t => t.Id == tenantId, ct).ConfigureAwait(false);
        var branch = await db.BranchSet.AsNoTracking().FirstAsync(b => b.Id == invoice.BranchId, ct).ConfigureAwait(false);
        var unitIds = invoice.Items.Select(i => i.UnitId).Distinct().ToList();
        var units = await db.Units.AsNoTracking().Where(u => unitIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.Code, ct).ConfigureAwait(false);
        // A line that drew on several batches (or partly on stock without a batch) names each, with its quantity.
        var stockRows = await db.StockTransactions.AsNoTracking()
            .Where(t => t.ReferenceType == BillingReferences.Invoice && t.ReferenceId == id && t.ReversalOfId == null && t.ReferenceLineId != null)
            .OrderBy(t => t.Id)
            .Select(t => new { LineId = t.ReferenceLineId!.Value, t.BatchId, t.Quantity, t.EnteredQuantity })
            .ToListAsync(ct).ConfigureAwait(false);
        var split = stockRows.GroupBy(r => r.LineId).Where(g => g.Count() > 1).ToDictionary(g => g.Key, g => g.ToList());
        var batchIds = invoice.Items.Where(i => i.BatchId != null).Select(i => i.BatchId!.Value)
            .Concat(split.Values.SelectMany(rows => rows).Where(r => r.BatchId != null).Select(r => r.BatchId!.Value))
            .Distinct().ToList();
        var batches = await db.ProductBatches.AsNoTracking().Where(b => batchIds.Contains(b.Id)).ToDictionaryAsync(b => b.Id, ct).ConfigureAwait(false);
        var createdBy = invoice.CreatedBy is { } userId
            ? await db.Users.AsNoTracking().Where(u => u.Id == userId).Select(u => u.FullName).FirstOrDefaultAsync(ct).ConfigureAwait(false)
            : null;

        var payments = await db.SalesPaymentAllocations.AsNoTracking().Where(a => a.InvoiceId == id)
            .Join(db.SalesPayments, a => a.PaymentId, p => p.Id, (a, p) => new { a, p })
            .Join(db.PaymentMethods, x => x.p.PaymentMethodId, m => m.Id, (x, m) => new { x.a, x.p, Method = m.Name })
            .OrderBy(x => x.a.AllocatedAt).ThenBy(x => x.a.Id)
            .Select(x => new InvoicePaymentView(x.p.Id, x.p.ReceiptNo, x.Method, x.a.Amount, x.p.Reference, x.a.AllocatedAt, x.a.ReleasedAt != null))
            .ToListAsync(ct).ConfigureAwait(false);

        var lines = invoice.Items.OrderBy(i => i.LineNo).Select(i =>
        {
            var batch = i.BatchId is { } b ? batches.GetValueOrDefault(b) : null;
            var batchNo = batch?.BatchNo;
            var expiry = batch?.ExpiryDate;
            if (split.TryGetValue(i.Id, out var rows))
            {
                // In the order the stock was taken: earliest expiry first, stock without a batch last.
                rows = rows.OrderBy(r => r.BatchId is { } ob && batches.TryGetValue(ob, out var o) ? (o.ExpiryDate ?? DateOnly.MaxValue).DayNumber : int.MaxValue)
                    .ThenBy(r => r.BatchId is { } nb && batches.TryGetValue(nb, out var n) ? n.BatchNo : "~", StringComparer.Ordinal).ToList();
                batchNo = string.Join(", ", rows.Select(r =>
                    $"{(r.BatchId is { } rb && batches.TryGetValue(rb, out var rowBatch) ? rowBatch.BatchNo : "no batch")} × {(-(r.EnteredQuantity ?? r.Quantity)).ToString("0.###", CultureInfo.InvariantCulture)}"));
                expiry = rows.Where(r => r.BatchId is { } rb && batches.ContainsKey(rb)).Select(r => batches[r.BatchId!.Value].ExpiryDate).Where(e => e != null).Min();
            }

            return new InvoiceLineView(
                i.LineNo, i.ProductId, i.ProductName, i.HsnCode, batchNo, expiry, units.GetValueOrDefault(i.UnitId, "?"),
                i.Quantity, i.Mrp, i.UnitPrice, i.PriceOverriddenBy is not null, i.DiscountPercent, i.DiscountAmount, i.InvoiceDiscountShare,
                i.TaxableAmount, i.GstRate, i.CgstAmount, i.SgstAmount, i.IgstAmount, i.LineTotal);
        }).ToList();
        var taxSummary = invoice.Items.GroupBy(i => i.GstRate).OrderBy(g => g.Key)
            .Select(g => new TaxSummaryRow(g.Key, g.Sum(i => i.TaxableAmount), g.Sum(i => i.CgstAmount), g.Sum(i => i.SgstAmount), g.Sum(i => i.IgstAmount)))
            .ToList();

        var address = string.Join(", ", new[] { branch.AddressLine1 ?? tenant.AddressLine1, branch.AddressLine2 ?? tenant.AddressLine2, branch.City ?? tenant.City, branch.PostalCode ?? tenant.PostalCode }
            .Where(p => !string.IsNullOrWhiteSpace(p)));
        var seller = new SellerView(
            tenant.LegalName, branch.Gstin ?? tenant.Gstin, tenant.Pan, branch.StateCode ?? tenant.StateCode, address.Length > 0 ? address : null,
            branch.Phone ?? tenant.Phone, branch.Name);

        return new InvoiceView(
            invoice.Id, invoice.InvoiceNo, BillingNames.Of(invoice.InvoiceType), invoice.InvoiceDate, invoice.CreatedAt, createdBy,
            BillingNames.Of(invoice.Status), BillingNames.Of(invoice.PaymentStatus), seller, invoice.WarehouseId, invoice.CustomerId,
            invoice.CustomerName, invoice.CustomerPhone, invoice.CustomerGstin, invoice.BillingAddress, invoice.PlaceOfSupply, invoice.IsInterstate,
            lines, taxSummary, invoice.Subtotal, invoice.ItemDiscountTotal, invoice.InvoiceDiscount, invoice.TaxableAmount, invoice.CgstAmount,
            invoice.SgstAmount, invoice.IgstAmount, invoice.RoundOff, invoice.GrandTotal, invoice.AmountPaid, invoice.AmountDue, payments,
            invoice.Notes, invoice.CancelledAt, invoice.CancelReason, canCancel && invoice.Status == InvoiceStatus.Posted);
    }

    /// <summary>A cancellation is allowed in the GST month of the invoice only (returns after that are credit notes, part B).</summary>
    public static bool InCancelPeriod(DateOnly invoiceDate, DateOnly today) => invoiceDate.Year == today.Year && invoiceDate.Month == today.Month;

    public static string Money(decimal amount) => amount.ToString("0.00", CultureInfo.InvariantCulture);
}
