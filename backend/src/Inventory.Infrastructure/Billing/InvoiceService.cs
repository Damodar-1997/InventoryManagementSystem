using Inventory.Application.Abstractions;
using Inventory.Application.Authorization;
using Inventory.Application.Billing;
using Inventory.Application.Features;
using Inventory.Application.Notifications;
using Inventory.Application.Stock;
using Inventory.Application.Sync;
using Inventory.Domain.Authorization;
using Inventory.Domain.Billing;
using Inventory.Domain.Catalog;
using Inventory.Domain.Documents;
using Inventory.Domain.Features;
using Inventory.Domain.Messaging;
using Inventory.Domain.Stock;
using Inventory.Domain.Tax;
using Inventory.Infrastructure.Email;
using Inventory.Infrastructure.Persistence;
using Inventory.Infrastructure.Stock;
using Inventory.Infrastructure.WhatsApp;
using Inventory.Shared;
using Inventory.Shared.Paging;
using Inventory.Shared.Results;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Billing;

/// <summary>
/// Sales invoices (docs/design/04 §3, ADR 0007). A sale is validated, totalled by <see cref="BillCalculator"/>,
/// numbered, posted to stock, paid and put on the customer's account in one database transaction: if any step
/// fails nothing is kept, not even the invoice number. Issued invoices are only ever cancelled, never edited.
/// </summary>
internal sealed class InvoiceService(
    InventoryDbContext db,
    IStockPostingService posting,
    IPermissionService permissions,
    IFeatureGate features,
    WarehouseAccess warehouses,
    DocumentNumbers numbers,
    TenantTime time,
    SalesSettingsStore settingsStore,
    SaleTax saleTax,
    BillingLocks locks,
    MoneyBook money,
    InvoiceViews views,
    INotificationPublisher publisher,
    InvoiceEmailService invoiceEmails,
    CustomerWhatsAppService customerWhatsApp,
    IAuditTrail audit,
    ITenantContext context,
    IClock clock) : IInvoiceService
{
    private const int ProductLimit = 40;
    private const int BrowseLimit = 120;
    private const int MaxPayments = 6;

    public async Task<Result<BillingSetup>> SetupAsync(CancellationToken cancellationToken)
    {
        var accessible = await warehouses.ListAsync(cancellationToken).ConfigureAwait(false);
        var branchIds = accessible.Select(w => w.BranchId).Distinct().ToList();
        var states = await db.BranchSet.AsNoTracking().Where(b => branchIds.Contains(b.Id)).ToDictionaryAsync(b => b.Id, b => b.StateCode, cancellationToken).ConfigureAwait(false);
        var methods = await MethodsAsync(cancellationToken).ConfigureAwait(false);
        var settings = await settingsStore.GetAsync(cancellationToken).ConfigureAwait(false);
        var first = accessible.Count > 0 ? accessible[0] : null;
        var tax = first is null ? null : await saleTax.ForBranchAsync(first.BranchId, cancellationToken).ConfigureAwait(false);
        var effective = await permissions.GetEffectiveAsync(cancellationToken).ConfigureAwait(false);
        var customersOn = await features.IsEnabledAsync(FeatureCodes.Customers, cancellationToken).ConfigureAwait(false);
        return new BillingSetup(
            accessible.Select(w => new BillingWarehouse(w.Id, w.Name, w.BranchId, w.BranchName, states.GetValueOrDefault(w.BranchId), w.IsDefault)).ToList(),
            methods.Select(m => new PaymentMethodView(m.Id, m.Code, m.Name, BillingNames.Of(m.MethodType), m.RequiresReference)).ToList(),
            settings,
            tax?.ChargeTax ?? false,
            BillingNames.Of(tax?.InvoiceType ?? InvoiceType.BillOfSupply),
            tax?.SellerStateCode,
            effective.Contains(PermissionCodes.SalesPriceOverride),
            effective.Contains(PermissionCodes.SalesDiscountAboveLimit),
            customersOn && effective.Contains(PermissionCodes.CustomersManage),
            await CategoriesAsync(cancellationToken).ConfigureAwait(false),
            await customerWhatsApp.StatusAsync(cancellationToken).ConfigureAwait(false));
    }

    private async Task<List<SaleCategory>> CategoriesAsync(CancellationToken cancellationToken)
    {
        var counts = await db.Products.AsNoTracking().Where(p => p.Status == ProductStatus.Active && p.CategoryId != null)
            .GroupBy(p => p.CategoryId!.Value).Select(g => new { Id = g.Key, Count = g.Count() })
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        var ids = counts.Select(c => c.Id).ToList();
        var names = await db.Categories.AsNoTracking().Where(c => c.IsActive && ids.Contains(c.Id))
            .ToDictionaryAsync(c => c.Id, c => c.Name, cancellationToken).ConfigureAwait(false);
        return counts.Where(c => names.ContainsKey(c.Id)).Select(c => new SaleCategory(c.Id, names[c.Id], c.Count))
            .OrderBy(c => c.Name, StringComparer.CurrentCultureIgnoreCase).ToList();
    }

    public async Task<Result<IReadOnlyList<SaleProduct>>> FindProductsAsync(SaleProductQuery query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var term = query.Q?.Trim();
        if (string.IsNullOrEmpty(term) && query.Browse != true)
        {
            return Array.Empty<SaleProduct>();
        }

        var warehouse = query.WarehouseId is { } wid ? await warehouses.FindAsync(wid, cancellationToken).ConfigureAwait(false) : null;
        if (warehouse is null)
        {
            return FieldErrors.For("warehouseId", "Choose the warehouse you are selling from.");
        }

        if (string.IsNullOrEmpty(term))
        {
            var active = db.Products.AsNoTracking().Where(p => p.Status == ProductStatus.Active);
            if (query.CategoryId is { } categoryId)
            {
                active = active.Where(p => p.CategoryId == categoryId);
            }

            // Priority order (smaller first; no number counts as 0), then by name.
            var browsed = await active.OrderBy(p => p.PriorityOrder ?? 0).ThenBy(p => p.Name).Take(BrowseLimit).Select(p => p.Id).ToListAsync(cancellationToken).ConfigureAwait(false);
            return await DescribeAsync(browsed, warehouse.Id, null, cancellationToken).ConfigureAwait(false);
        }

        // An exact barcode wins and says which pack was scanned.
        var scanned = await db.ProductBarcodes.AsNoTracking().Where(b => b.Code == term)
            .Select(b => new { b.ProductId, b.Code, UnitId = db.ProductUnits.Where(u => u.Id == b.ProductUnitId).Select(u => (Guid?)u.UnitId).FirstOrDefault() })
            .FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        var scannedId = scanned?.ProductId;
        var pattern = "%" + term.Replace("\\", "\\\\", StringComparison.Ordinal).Replace("%", "\\%", StringComparison.Ordinal).Replace("_", "\\_", StringComparison.Ordinal) + "%";
        var ids = await db.Products.AsNoTracking().Where(p => p.Status == ProductStatus.Active)
            .Where(p => p.Id == scannedId || EF.Functions.ILike(p.Name, pattern, "\\") || EF.Functions.ILike(p.Sku, pattern, "\\"))
            .OrderBy(p => p.Id == scannedId ? 0 : 1).ThenBy(p => p.PriorityOrder ?? 0).ThenBy(p => p.Name).Take(ProductLimit).Select(p => p.Id)
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        return await DescribeAsync(ids, warehouse.Id, scanned is null ? null : (scanned.ProductId, scanned.Code, scanned.UnitId), cancellationToken).ConfigureAwait(false);
    }

    private async Task<List<SaleProduct>> DescribeAsync(List<Guid> ids, Guid warehouseId, (Guid ProductId, string Code, Guid? UnitId)? scanned, CancellationToken cancellationToken)
    {
        var scannedId = scanned?.ProductId;
        var products = await StockLines.LoadProductsAsync(db, ids, cancellationToken).ConfigureAwait(false);
        var balances = await db.StockBalances.AsNoTracking().Where(b => b.WarehouseId == warehouseId && ids.Contains(b.ProductId))
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        var batchIds = balances.Where(b => b.BatchId != null).Select(b => b.BatchId!.Value).ToList();
        var batches = await db.ProductBatches.AsNoTracking().Where(b => batchIds.Contains(b.Id)).ToDictionaryAsync(b => b.Id, cancellationToken).ConfigureAwait(false);
        var batchOn = await features.IsEnabledAsync(FeatureCodes.BatchTracking, cancellationToken).ConfigureAwait(false);
        var today = await time.TodayAsync(cancellationToken).ConfigureAwait(false);

        var result = new List<SaleProduct>();
        foreach (var id in ids)
        {
            if (!products.TryGetValue(id, out var sp))
            {
                continue;
            }

            var p = sp.Product;
            var own = balances.Where(b => b.ProductId == id).ToList();
            var saleBatches = batchOn && sp.IsBatchTracked
                ? own.Where(b => b.BatchId is { } bid && batches.ContainsKey(bid) && b.Available > 0)
                    .Select(b => batches[b.BatchId!.Value])
                    .Where(b => b.ExpiryDate is null || b.ExpiryDate >= today)
                    .OrderBy(b => b.ExpiryDate ?? DateOnly.MaxValue).ThenBy(b => b.BatchNo)
                    .Select(b => new SaleBatch(b.Id, b.BatchNo, b.ExpiryDate, own.First(x => x.BatchId == b.Id).Available)).ToList()
                : [];
            var isScanned = id == scannedId;
            result.Add(new SaleProduct(
                p.Id, p.Sku, p.Name, p.HsnCode, p.GstRate, p.PriceIncludesTax, CatalogNames.Of(p.TrackingMode), own.Sum(b => b.Available),
                SaleUnits(sp), saleBatches, isScanned ? scanned!.Value.Code : null, isScanned ? scanned!.Value.UnitId : null, p.CategoryId, p.ImageFileId));
        }

        return result;
    }

    public Task<Result<InvoiceCreated>> CreateAsync(CreateInvoiceRequest request, CancellationToken cancellationToken) =>
        CreateCoreAsync(request, null, cancellationToken);

    public Task<Result<InvoiceCreated>> CreateOfflineAsync(CreateInvoiceRequest request, OfflineSale offline, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(offline);
        return CreateCoreAsync(request, offline, cancellationToken);
    }

    /// <summary>
    /// A sale. Offline (<paramref name="offline"/> set, docs/design/05 §5): the sale already happened, so the phone's
    /// number, date and seen prices are kept, a product or customer made inactive since the phone synced is still
    /// sold to, and stock may go below zero when the business allows it for offline sales; what was overlooked is
    /// returned as warnings. A manager's acceptance also skips the credit, price and discount limits.
    /// </summary>
    private async Task<Result<InvoiceCreated>> CreateCoreAsync(CreateInvoiceRequest request, OfflineSale? offline, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var errors = new FieldErrors();
        var warnings = new List<string>();
        var accepted = offline?.ManagerAccepted == true;
        if (request.ClientTransactionId is not { } clientTxnId || clientTxnId == Guid.Empty)
        {
            return FieldErrors.For("clientTransactionId", "The billing screen must send a transaction id.");
        }

        if (await FindByClientTxnAsync(clientTxnId, cancellationToken).ConfigureAwait(false) is { } existing)
        {
            return new InvoiceCreated(existing, Created: false);
        }

        var warehouse = request.WarehouseId is { } wid ? await warehouses.FindAsync(wid, cancellationToken).ConfigureAwait(false) : null;
        errors.AddIf(warehouse is null, "warehouseId", "Choose the warehouse you are selling from.");

        Customer? customer = null;
        if (request.CustomerId is { } customerId)
        {
            var on = await features.EnsureAsync(FeatureCodes.Customers, cancellationToken).ConfigureAwait(false);
            if (on.IsFailure)
            {
                return on.Error!;
            }

            customer = await db.Customers.AsNoTracking().FirstOrDefaultAsync(c => c.Id == customerId && (c.IsActive || offline != null), cancellationToken).ConfigureAwait(false);
            errors.AddIf(customer is null, "customerId", "This customer was not found or is inactive.");
            if (customer is { IsActive: false })
            {
                warnings.Add($"{customer.Name} was made inactive after the phone last synced.");
            }
        }

        var walkInName = Clean(request.CustomerName);
        var walkInPhone = Clean(request.CustomerPhone);
        errors.AddIf(walkInName?.Length > Customer.NameMaxLength, "customerName", $"Use at most {Customer.NameMaxLength} characters.");
        errors.AddIf(walkInPhone?.Length > 20, "customerPhone", "Use at most 20 characters.");
        var walkInEmail = Clean(request.CustomerEmail)?.ToLowerInvariant();
        errors.AddIf(walkInEmail is not null && !EmailAddresses.IsValid(walkInEmail), "customerEmail", "Enter a valid e-mail address, or leave it empty.");
        var notes = Clean(request.Notes);
        errors.AddIf(notes?.Length > SalesInvoice.NotesMaxLength, "notes", $"Use at most {SalesInvoice.NotesMaxLength} characters.");

        var lines = request.Lines ?? [];
        errors.AddIf(lines.Count == 0, "lines", "Add at least one product.");
        errors.AddIf(lines.Count > SalesInvoice.MaxLines, "lines", $"Use at most {SalesInvoice.MaxLines} lines per invoice.");
        var paymentLines = request.Payments ?? [];
        errors.AddIf(paymentLines.Count > MaxPayments, "payments", $"Use at most {MaxPayments} payments per invoice.");
        if (!errors.IsEmpty)
        {
            return errors.ToError();
        }

        // ---- Lines: product, unit, batch, price and discount, all checked here ----
        var settings = await settingsStore.GetAsync(cancellationToken).ConfigureAwait(false);
        var effective = await permissions.GetEffectiveAsync(cancellationToken).ConfigureAwait(false);
        var products = await StockLines.LoadProductsAsync(db, lines.Select(l => l.ProductId), cancellationToken).ConfigureAwait(false);
        var planned = await PlanLinesAsync(lines, products, warehouse!, settings, effective, errors, offline, warnings, cancellationToken).ConfigureAwait(false);
        if (planned.IsFailure)
        {
            return planned.Error!;
        }

        var tax = await saleTax.ForBranchAsync(warehouse!.BranchId, cancellationToken).ConfigureAwait(false);
        var placeOfSupply = customer?.StateCode ?? tax.SellerStateCode ?? "";
        var interstate = tax.ChargeTax && tax.SellerStateCode is not null && customer?.StateCode is not null && customer.StateCode != tax.SellerStateCode;
        var invoiceDiscount = request.InvoiceDiscount ?? 0;
        errors.AddIf(invoiceDiscount < 0 || decimal.Round(invoiceDiscount, 2) != invoiceDiscount, "invoiceDiscount", "Enter an amount of zero or more, with at most 2 decimals.");
        if (!errors.IsEmpty)
        {
            return errors.ToError();
        }

        BillResult totals;
        try
        {
            totals = BillCalculator.Calculate(new BillInput(
                planned.Value!.Select(l => new BillLineInput(l.Quantity, l.UnitPrice, l.DiscountPercent, l.DiscountAmount, l.Product.Product.GstRate, l.Product.Product.PriceIncludesTax)).ToList(),
                invoiceDiscount, interstate, tax.ChargeTax, settings.RoundOff));
        }
        catch (ArgumentException ex)
        {
            return FieldErrors.For(ex.Message.Contains("bill discount", StringComparison.Ordinal) ? "invoiceDiscount" : "lines", ex.Message.Split(" (Parameter", 2)[0]);
        }

        var netBeforeBillDiscount = totals.Subtotal - totals.ItemDiscountTotal;
        if (invoiceDiscount > 0 && netBeforeBillDiscount > 0 && invoiceDiscount * 100 / netBeforeBillDiscount > settings.DiscountLimitPercent
            && !effective.Contains(PermissionCodes.SalesDiscountAboveLimit) && !accepted)
        {
            return DiscountDenied(settings);
        }

        // ---- Payments ----
        var methods = (await MethodsAsync(cancellationToken).ConfigureAwait(false)).ToDictionary(m => m.Id);
        for (var i = 0; i < paymentLines.Count; i++)
        {
            var p = paymentLines[i];
            var method = methods.GetValueOrDefault(p.PaymentMethodId);
            errors.AddIf(method is null, $"payments[{i}].paymentMethodId", "Choose how the customer paid.");
            errors.AddIf(p.Amount <= 0 || decimal.Round(p.Amount, 2) != p.Amount, $"payments[{i}].amount", "Enter an amount above zero, with at most 2 decimals.");
            errors.AddIf(method?.RequiresReference == true && string.IsNullOrWhiteSpace(p.Reference), $"payments[{i}].reference", "Enter the reference number.");
            errors.AddIf(p.Reference?.Trim().Length > SalesPayment.ReferenceMaxLength, $"payments[{i}].reference", $"Use at most {SalesPayment.ReferenceMaxLength} characters.");
        }

        if (!errors.IsEmpty)
        {
            return errors.ToError();
        }

        var paid = paymentLines.Sum(p => p.Amount);
        if (customer is null && paid > totals.GrandTotal)
        {
            return Error.Rule(ErrorCodes.Overpayment, $"The payments ({InvoiceViews.Money(paid)}) are more than the bill ({InvoiceViews.Money(totals.GrandTotal)}). Enter the amount kept, not the cash handed over.");
        }

        if (customer is null && paid < totals.GrandTotal)
        {
            return Error.Rule(ErrorCodes.CreditNotAllowed, "A walk-in sale must be paid in full. Choose a customer to sell on credit.");
        }

        // ---- Post: one transaction ----
        var today = await time.TodayAsync(cancellationToken).ConfigureAwait(false);
        var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        await using (transaction.ConfigureAwait(false))
        {
            var now = clock.UtcNow;
            List<SalesPayment> credits = [];
            if (customer is not null)
            {
                customer = await locks.CustomerAsync(customer.Id, cancellationToken).ConfigureAwait(false);
                if (request.UseCredit == true)
                {
                    credits = await locks.UnusedCreditAsync(customer!.Id, cancellationToken).ConfigureAwait(false);
                }

                var creditUsed = Math.Min(credits.Sum(c => c.UnallocatedAmount), totals.GrandTotal);
                var due = totals.GrandTotal - creditUsed - paid;
                if (due > 0 && accepted)
                {
                    warnings.Add($"Accepted on credit: {customer!.Name} owes {InvoiceViews.Money(customer.CurrentBalance + totals.GrandTotal - paid)} after this bill.");
                }
                else if (due > 0)
                {
                    // The balance already counts unused advances, so it is the balance after this sale that must fit the limit.
                    var after = customer!.CurrentBalance + totals.GrandTotal - paid;
                    if (customer.CreditLimit is not > 0)
                    {
                        return Rollback(Error.Rule(ErrorCodes.CreditNotAllowed, $"{customer.Name} has no credit limit, so the bill must be paid in full ({InvoiceViews.Money(due)} short)."));
                    }

                    if (after > customer.CreditLimit)
                    {
                        return Rollback(Error.Rule(ErrorCodes.CreditLimitExceeded,
                            $"This sale takes {customer.Name} to {InvoiceViews.Money(after)}, above their credit limit of {InvoiceViews.Money(customer.CreditLimit.Value)}.",
                            new Dictionary<string, object?> { ["balance"] = customer.CurrentBalance, ["creditLimit"] = customer.CreditLimit, ["due"] = due }));
                    }
                }
            }

            // An offline bill keeps the number and date printed on the phone; the phone's series remembers the number.
            var invoiceDate = offline?.InvoiceDate ?? today;
            var fiscalYear = FiscalYears.Of(invoiceDate);
            if (offline is not null)
            {
                foreach (var used in new[] { offline.InvoiceNo, offline.OriginalNo }.OfType<string>().Distinct())
                {
                    if (DocumentNumbers.DeviceNumberOf(used, offline.SeriesCode, fiscalYear) is { } n)
                    {
                        await numbers.RecordDeviceNumberAsync(offline.DeviceId, offline.SeriesCode, fiscalYear, n, cancellationToken).ConfigureAwait(false);
                    }
                }

                if (offline.OriginalNo is { } original && offline.InvoiceNo is null)
                {
                    notes = Truncate($"Offline bill no. {original}" + (notes is null ? "" : " · " + notes), SalesInvoice.NotesMaxLength);
                }
            }

            var number = offline?.InvoiceNo
                ?? await numbers.NextAsync(DocumentTypes.SalesInvoice, BillingReferences.InvoiceNumberCode, invoiceDate, cancellationToken).ConfigureAwait(false);
            var party = new InvoiceParty(
                customer?.Id, customer?.Name ?? walkInName, customer?.Phone ?? walkInPhone, customer?.Gstin, customer?.AddressText, placeOfSupply, interstate);
            var invoice = SalesInvoice.Create(number, tax.InvoiceType, fiscalYear, warehouse.BranchId, warehouse.Id, party, invoiceDate, totals,
                clientTxnId, notes, context.UserId, now);
            if (offline is not null)
            {
                invoice.MadeOffline(offline.DeviceId, offline.DeviceCreatedAt);
            }
            var movements = new List<StockMovementRequest>();
            foreach (var (line, result) in planned.Value!.Zip(totals.Lines))
            {
                var p = line.Product.Product;
                var item = invoice.AddItem(new SalesInvoiceItemData(
                    p.Id, p.Name, p.HsnCode, line.BatchId, line.Unit.UnitId, line.Unit.Factor, line.Quantity, line.BaseQuantity, line.Mrp,
                    line.ListPrice, line.UnitPrice, line.PriceChanged ? context.UserId : null, line.DiscountPercent), result, now);
                // One stock row per batch the line draws on; the quantity entered (in the sale unit) is split the same way.
                foreach (var portion in line.Portions)
                {
                    var entered = line.Portions.Count == 1
                        ? line.Quantity
                        : decimal.Round(portion.BaseQuantity / line.Unit.Factor, StockMath.QuantityDecimals, MidpointRounding.AwayFromZero);
                    movements.Add(new StockMovementRequest(
                        warehouse.Id, p.Id, portion.BatchId, -portion.BaseQuantity, null, StockTxnType.Sale, line.Unit.UnitId, -entered, line.Unit.Factor, item.Id));
                }
            }

            // Offline: the goods left when the phone says (never later than now); stock may go below zero when allowed.
            var occurredAt = offline is null ? now : offline.DeviceCreatedAt < now ? offline.DeviceCreatedAt : now;
            var postedStock = await posting.PostAsync(
                new StockPostingRequest(BillingReferences.Invoice, invoice.Id, number, offline is null ? null : "Offline bill", occurredAt, movements,
                    AllowNegative: offline is not null && (offline.AllowNegativeStock || accepted)), cancellationToken).ConfigureAwait(false);
            if (postedStock.IsFailure)
            {
                return Rollback(postedStock.Error!);
            }

            if (offline is not null)
            {
                var shortByItem = postedStock.Value!.Where(m => m.BalanceAfter < 0).Select(m => m.ReferenceLineId).ToHashSet();
                foreach (var item in invoice.Items.Where(i => shortByItem.Contains(i.Id)).DistinctBy(i => i.ProductId))
                {
                    warnings.Add($"{item.ProductName}: sold more than the stock in {warehouse.Name}; the stock is now below zero. Count it and correct the stock.");
                }
            }

            // A line's cost is the weighted cost of the stock rows it drew on.
            var byLine = postedStock.Value!.ToLookup(m => m.ReferenceLineId);
            foreach (var item in invoice.Items)
            {
                var rows = byLine[item.Id].ToList();
                var quantity = rows.Sum(r => -r.Quantity);
                var cost = quantity == 0 ? 0 : decimal.Round(rows.Sum(r => -r.Quantity * r.UnitCost) / quantity, StockMath.CostDecimals, MidpointRounding.AwayFromZero);
                invoice.RecordCost(item, cost);
            }

            db.SalesInvoices.Add(invoice);
            if (customer is not null && totals.GrandTotal > 0)
            {
                db.PartyLedger.Add(PartyLedgerEntry.ForCustomer(customer, LedgerEntryTypes.Invoice, totals.GrandTotal, 0, BillingReferences.Invoice, invoice.Id, number,
                    null, context.UserId, now));
            }

            // Unused advances first, then today's payments; whatever is left of a payment stays as customer credit.
            var remaining = totals.GrandTotal;
            foreach (var credit in credits)
            {
                var use = Math.Min(credit.UnallocatedAmount, remaining);
                if (use <= 0)
                {
                    break;
                }

                db.SalesPaymentAllocations.Add(credit.Allocate(invoice.Id, use, now));
                remaining -= use;
            }

            foreach (var line in paymentLines)
            {
                var method = methods[line.PaymentMethodId];
                var receiptNo = await numbers.NextAsync(DocumentTypes.SalesReceipt, BillingReferences.ReceiptNumberCode, today, cancellationToken).ConfigureAwait(false);
                var payment = SalesPayment.Create(receiptNo, warehouse.BranchId, customer?.Id, PaymentKind.Receipt, line.Amount, method, Clean(line.Reference),
                    Ids.New(now), null, context.UserId, now);
                db.SalesPayments.Add(payment);
                var use = Math.Min(line.Amount, remaining);
                if (use > 0)
                {
                    db.SalesPaymentAllocations.Add(payment.Allocate(invoice.Id, use, now));
                    remaining -= use;
                }

                money.Record(payment.AccountId, true, line.Amount, PaymentTransaction.SaleReceipt, method.Id, BillingReferences.Payment, payment.Id, receiptNo);
                if (customer is not null)
                {
                    db.PartyLedger.Add(PartyLedgerEntry.ForCustomer(customer, LedgerEntryTypes.Receipt, 0, line.Amount, BillingReferences.Payment, payment.Id, receiptNo,
                        $"{method.Name} for {number}", context.UserId, now));
                }
            }

            invoice.SetPaid(totals.GrandTotal - remaining);
            await money.ApplyAsync(cancellationToken).ConfigureAwait(false);

            // Notifications and the automatic e-mail are written in the bill's transaction: saved with it or not at all.
            var who = invoice.CustomerName ?? "Walk-in customer";
            var paidText = invoice.AmountDue > 0
                ? $"paid {InvoiceEmailRenderer.Money(invoice.AmountPaid)}, due {InvoiceEmailRenderer.Money(invoice.AmountDue)}"
                : "paid in full";
            await publisher.PublishAsync(new NotificationMessage(
                NotificationTypes.NewBill, NotificationSeverities.Info,
                $"New bill {number}{(offline is null ? "" : " (offline)")} · {InvoiceEmailRenderer.Money(invoice.GrandTotal)}",
                $"{who} · {invoice.Items.Count} {(invoice.Items.Count == 1 ? "item" : "items")} · {paidText} · {warehouse.BranchName}",
                invoice.BranchId, BillingReferences.Invoice, invoice.Id, [PermissionCodes.SalesView, PermissionCodes.ReportsAllUsers], SkipActor: true), cancellationToken).ConfigureAwait(false);
            await invoiceEmails.QueueAutomaticAsync(invoice.Id, customer?.Email ?? walkInEmail, invoice.CustomerName, cancellationToken).ConfigureAwait(false);
            await customerWhatsApp.QueueBillAutomaticAsync(
                invoice.Id, number, invoice.CustomerName, invoice.CustomerPhone, invoice.GrandTotal, invoice.AmountDue, cancellationToken).ConfigureAwait(false);

            audit.Record(AuditActions.InvoiceCreated, "sales_invoice", invoice.Id, newValues: new
            {
                invoice.InvoiceNo,
                invoice.GrandTotal,
                invoice.AmountPaid,
                invoice.CustomerId,
                Lines = invoice.Items.Count,
                PriceChanged = planned.Value.Count(l => l.PriceChanged),
                Offline = offline is null ? null : new { offline.DeviceId, offline.DeviceCreatedAt, offline.OriginalNo, offline.ManagerAccepted, Warnings = warnings },
            });

            try
            {
                await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
                await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
            }
            catch (DbUpdateException ex) when (ex.IsUniqueViolation("ux_sales_invoices_client_txn"))
            {
                // The same bill arrived twice at the same moment (double click, retry): the other request posted it.
                db.ChangeTracker.Clear();
                await transaction.RollbackAsync(cancellationToken).ConfigureAwait(false);
                var other = await FindByClientTxnAsync(clientTxnId, cancellationToken).ConfigureAwait(false);
                return other is null ? throw new InvalidOperationException("Duplicate bill without an invoice.", ex) : new InvoiceCreated(other, Created: false);
            }
            catch (DbUpdateException ex) when (offline is not null && ex.IsUniqueViolation("ux_sales_invoices_no"))
            {
                // Another bill already has this number (the phone was restored from a backup, say): a manager renumbers it.
                db.ChangeTracker.Clear();
                await transaction.RollbackAsync(cancellationToken).ConfigureAwait(false);
                return Error.Conflict(ErrorCodes.InvoiceNumberTaken, $"Another bill already has the number {number}.");
            }

            db.ChangeTracker.Clear();
            var view = await views.BuildAsync(invoice.Id, await CanCancelAsync(cancellationToken).ConfigureAwait(false), cancellationToken).ConfigureAwait(false);
            return new InvoiceCreated(view!, Created: true, warnings);
        }
    }

    public async Task<Result<PagedResult<InvoiceListItem>>> ListAsync(InvoiceListQuery query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var page = new PageRequest(query.Page, query.PageSize);
        var scope = await warehouses.ScopeAsync(query.WarehouseId, cancellationToken).ConfigureAwait(false);
        if (scope is null)
        {
            return FieldErrors.For("warehouseId", "This warehouse was not found.");
        }

        var invoices = db.SalesInvoices.AsNoTracking().Where(i => scope.Contains(i.WarehouseId));
        if (Clean(query.Q) is { } q)
        {
            var pattern = "%" + q.Replace("\\", "\\\\", StringComparison.Ordinal).Replace("%", "\\%", StringComparison.Ordinal).Replace("_", "\\_", StringComparison.Ordinal) + "%";
            invoices = invoices.Where(i => EF.Functions.ILike(i.InvoiceNo, pattern, "\\") || (i.CustomerName != null && EF.Functions.ILike(i.CustomerName, pattern, "\\"))
                || (i.CustomerPhone != null && EF.Functions.ILike(i.CustomerPhone, pattern, "\\")));
        }

        if (query.From is { } from)
        {
            invoices = invoices.Where(i => i.InvoiceDate >= from);
        }

        if (query.To is { } to)
        {
            invoices = invoices.Where(i => i.InvoiceDate <= to);
        }

        if (query.CustomerId is { } customerId)
        {
            invoices = invoices.Where(i => i.CustomerId == customerId);
        }

        invoices = query.Status?.Trim().ToLowerInvariant() switch
        {
            "posted" => invoices.Where(i => i.Status == InvoiceStatus.Posted),
            "cancelled" => invoices.Where(i => i.Status == InvoiceStatus.Cancelled),
            _ => invoices,
        };
        invoices = query.Payment?.Trim().ToLowerInvariant() switch
        {
            "unpaid" => invoices.Where(i => i.Status == InvoiceStatus.Posted && i.PaymentStatus == PaymentStatus.Unpaid),
            "partial" => invoices.Where(i => i.Status == InvoiceStatus.Posted && i.PaymentStatus == PaymentStatus.Partial),
            "paid" => invoices.Where(i => i.Status == InvoiceStatus.Posted && i.PaymentStatus == PaymentStatus.Paid),
            "due" => invoices.Where(i => i.Status == InvoiceStatus.Posted && i.AmountDue > 0),
            _ => invoices,
        };

        var total = await invoices.CountAsync(cancellationToken).ConfigureAwait(false);
        var rows = await invoices.OrderByDescending(i => i.CreatedAt).ThenByDescending(i => i.Id).Skip(page.Skip).Take(page.PageSize)
            .Select(i => new
            {
                i.Id, i.InvoiceNo, i.InvoiceDate, i.CreatedAt, i.InvoiceType, i.Status, i.PaymentStatus, i.CustomerId, i.CustomerName, i.CustomerPhone,
                Lines = i.Items.Count, i.GrandTotal, i.AmountPaid, i.AmountDue,
            })
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        var items = rows.Select(r => new InvoiceListItem(
            r.Id, r.InvoiceNo, r.InvoiceDate, r.CreatedAt, BillingNames.Of(r.InvoiceType), BillingNames.Of(r.Status), BillingNames.Of(r.PaymentStatus),
            r.CustomerId, r.CustomerName, r.CustomerPhone, r.Lines, r.GrandTotal, r.AmountPaid, r.AmountDue)).ToList();
        return new PagedResult<InvoiceListItem>(items, page.Page, page.PageSize, total);
    }

    public async Task<Result<InvoiceView>> GetAsync(Guid id, bool reprint, CancellationToken cancellationToken)
    {
        var warehouseId = await db.SalesInvoices.AsNoTracking().Where(i => i.Id == id).Select(i => (Guid?)i.WarehouseId)
            .FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        if (warehouseId is null || await warehouses.FindAsync(warehouseId.Value, cancellationToken).ConfigureAwait(false) is null)
        {
            return Error.NotFound("The invoice");
        }

        var view = await views.BuildAsync(id, await CanCancelAsync(cancellationToken).ConfigureAwait(false), cancellationToken).ConfigureAwait(false);
        if (reprint)
        {
            audit.Record(AuditActions.InvoiceReprinted, "sales_invoice", id, newValues: new { view!.InvoiceNo });
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        }

        return view!;
    }

    public async Task<Result<InvoiceView>> CancelAsync(Guid id, CancelInvoiceRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var header = await db.SalesInvoices.AsNoTracking().Where(i => i.Id == id).Select(i => new { i.WarehouseId, i.CustomerId })
            .FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        if (header is null || await warehouses.FindAsync(header.WarehouseId, cancellationToken).ConfigureAwait(false) is null)
        {
            return Error.NotFound("The invoice");
        }

        var reason = Clean(request.Reason);
        if (reason is null)
        {
            return FieldErrors.For("reason", "Say why this invoice is being cancelled.");
        }

        if (reason.Length > SalesInvoice.CancelReasonMaxLength)
        {
            return FieldErrors.For("reason", $"Use at most {SalesInvoice.CancelReasonMaxLength} characters.");
        }

        var refund = header.CustomerId is null || request.Refund == true;
        var methods = (await MethodsAsync(cancellationToken).ConfigureAwait(false)).ToDictionary(m => m.Id);
        if (refund && request.RefundMethodId is { } refundMethod && !methods.ContainsKey(refundMethod))
        {
            return FieldErrors.For("refundMethodId", "Choose how the money is paid back.");
        }

        var today = await time.TodayAsync(cancellationToken).ConfigureAwait(false);
        var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        await using (transaction.ConfigureAwait(false))
        {
            var now = clock.UtcNow;
            var customer = header.CustomerId is { } cid ? await locks.CustomerAsync(cid, cancellationToken).ConfigureAwait(false) : null;
            var invoice = (await locks.InvoicesAsync([id], cancellationToken).ConfigureAwait(false)).Single();
            await db.Entry(invoice).Collection(i => i.Items).LoadAsync(cancellationToken).ConfigureAwait(false);
            if (invoice.Status != InvoiceStatus.Posted)
            {
                return Rollback(Error.Conflict(ErrorCodes.InvalidStatusTransition, "This invoice is already cancelled."));
            }

            if (!InvoiceViews.InCancelPeriod(invoice.InvoiceDate, today))
            {
                return Rollback(Error.Rule(ErrorCodes.CancelPeriodClosed,
                    "Invoices can be cancelled only in the month they were issued, because that month's GST return may already be filed. Use a sales return instead."));
            }

            if (invoice.Items.Any(i => i.QtyReturned > 0))
            {
                return Rollback(Error.Rule(ErrorCodes.InvalidStatusTransition, "Goods from this invoice were returned, so it cannot be cancelled."));
            }

            // Stock comes back at the cost it left at (docs/design/04 §1.4).
            var originals = await db.StockTransactions.AsNoTracking()
                .Where(t => t.ReferenceType == BillingReferences.Invoice && t.ReferenceId == id && t.ReversalOfId == null)
                .OrderBy(t => t.Id).ToListAsync(cancellationToken).ConfigureAwait(false);
            var movements = originals.Select(t => new StockMovementRequest(
                t.WarehouseId, t.ProductId, t.BatchId, -t.Quantity, t.UnitCost, StockTxnType.SaleCancel,
                t.EnteredUnitId, t.EnteredQuantity is { } q ? -q : null, t.ConversionFactor, t.ReferenceLineId, t.Id)).ToList();
            if (movements.Count > 0)
            {
                var posted = await posting.PostAsync(
                    new StockPostingRequest(BillingReferences.Invoice, id, invoice.InvoiceNo, "Cancelled: " + reason, now, movements), cancellationToken).ConfigureAwait(false);
                if (posted.IsFailure)
                {
                    return Rollback(posted.Error!);
                }
            }

            // Payments applied to the invoice are released: they become customer credit, or are paid back.
            var allocations = await db.SalesPaymentAllocations.Where(a => a.InvoiceId == id && a.ReleasedAt == null)
                .Select(a => a.PaymentId).Distinct().ToArrayAsync(cancellationToken).ConfigureAwait(false);
            var payments = await locks.PaymentsAsync(allocations, cancellationToken).ConfigureAwait(false);
            if (customer is not null && invoice.GrandTotal > 0)
            {
                db.PartyLedger.Add(PartyLedgerEntry.ForCustomer(customer, LedgerEntryTypes.InvoiceCancel, 0, invoice.GrandTotal, BillingReferences.Invoice, id,
                    invoice.InvoiceNo, "Cancelled: " + reason, context.UserId, now));
            }

            var refunded = 0m;
            foreach (var payment in payments)
            {
                var released = 0m;
                foreach (var allocation in payment.Allocations.Where(a => a.InvoiceId == id && a.IsActive).ToList())
                {
                    payment.Release(allocation, context.UserId, now);
                    released += allocation.Amount;
                }

                if (!refund || released == 0)
                {
                    continue;
                }

                var method = request.RefundMethodId is { } chosen ? methods[chosen] : methods.GetValueOrDefault(payment.PaymentMethodId)
                    ?? throw new InvalidOperationException("The payment method of a payment is missing.");
                payment.UseForRefund(released);
                var receiptNo = await numbers.NextAsync(DocumentTypes.SalesReceipt, BillingReferences.ReceiptNumberCode, today, cancellationToken).ConfigureAwait(false);
                var refundPayment = SalesPayment.Create(receiptNo, invoice.BranchId, customer?.Id, PaymentKind.Refund, released, method, payment.ReceiptNo,
                    Ids.New(now), id, context.UserId, now);
                db.SalesPayments.Add(refundPayment);
                money.Record(refundPayment.AccountId, false, released, PaymentTransaction.CustomerRefund, method.Id, BillingReferences.Payment, refundPayment.Id, receiptNo);
                if (customer is not null)
                {
                    db.PartyLedger.Add(PartyLedgerEntry.ForCustomer(customer, LedgerEntryTypes.Refund, released, 0, BillingReferences.Payment, refundPayment.Id, receiptNo,
                        $"Refund for {invoice.InvoiceNo}", context.UserId, now));
                }

                refunded += released;
            }

            invoice.Cancel(reason, context.UserId, now);
            await money.ApplyAsync(cancellationToken).ConfigureAwait(false);
            await publisher.PublishAsync(new NotificationMessage(
                NotificationTypes.BillCancelled, NotificationSeverities.Warning,
                $"Bill {invoice.InvoiceNo} cancelled · {InvoiceEmailRenderer.Money(invoice.GrandTotal)}",
                $"{invoice.CustomerName ?? "Walk-in customer"} · reason: {reason}{(refunded > 0 ? $" · refunded {InvoiceEmailRenderer.Money(refunded)}" : string.Empty)}",
                invoice.BranchId, BillingReferences.Invoice, invoice.Id, [PermissionCodes.SalesView, PermissionCodes.ReportsAllUsers], SkipActor: true), cancellationToken).ConfigureAwait(false);
            audit.Record(AuditActions.InvoiceCancelled, "sales_invoice", id, newValues: new { invoice.InvoiceNo, Reason = reason, invoice.GrandTotal, Refunded = refunded });
            if (refunded > 0)
            {
                audit.Record(AuditActions.CustomerRefunded, "sales_invoice", id, newValues: new { invoice.InvoiceNo, Amount = refunded });
            }

            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        }

        db.ChangeTracker.Clear();
        return (await views.BuildAsync(id, canCancel: false, cancellationToken).ConfigureAwait(false))!;
    }

    public async Task<Result<SalesSettings>> GetSettingsAsync(CancellationToken cancellationToken) =>
        await settingsStore.GetAsync(cancellationToken).ConfigureAwait(false);

    public async Task<Result<SalesSettings>> UpdateSettingsAsync(SalesSettings settings, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(settings);
        if (settings.DiscountLimitPercent is < 0 or > 100 || decimal.Round(settings.DiscountLimitPercent, 2) != settings.DiscountLimitPercent)
        {
            return FieldErrors.For("discountLimitPercent", "Enter a percentage from 0 to 100.");
        }

        settings = settings with { UpiId = UpiRules.NormaliseId(settings.UpiId), UpiPayeeName = UpiRules.NormaliseName(settings.UpiPayeeName) };
        if (settings.UpiId is { } upiId && !UpiRules.IsValidId(upiId))
        {
            return FieldErrors.For("upiId", "Enter a UPI ID like yourshop@okhdfcbank.");
        }

        if (settings.UpiPayeeName is { } payee && !UpiRules.IsValidName(payee))
        {
            return FieldErrors.For("upiPayeeName", $"Use at most {UpiRules.MaxPayeeName} characters.");
        }

        settings = settings with { WhatsAppFooter = string.IsNullOrWhiteSpace(settings.WhatsAppFooter) ? null : settings.WhatsAppFooter.Trim() };
        if (settings.WhatsAppFooter is { Length: > SalesSettings.WhatsAppFooterMaxLength })
        {
            return FieldErrors.For("whatsAppFooter", $"Use at most {SalesSettings.WhatsAppFooterMaxLength} characters.");
        }

        var before = await settingsStore.GetAsync(cancellationToken).ConfigureAwait(false);
        await settingsStore.SetAsync(settings, cancellationToken).ConfigureAwait(false);
        audit.Record(AuditActions.SalesSettingsUpdated, "tenant_setting", null, before, settings);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return settings;
    }

    // ---- Lines ---------------------------------------------------------------------------------------------------------

    /// <summary>
    /// A bill line. <see cref="BatchId"/> is the batch printed on the invoice line when its stock comes from one batch;
    /// <see cref="Portions"/> say where the stock comes from (several batches, and stock without a batch, may share a line).
    /// </summary>
    private sealed record PlannedLine(
        StockProduct Product, StockUnit Unit, Guid? BatchId, IReadOnlyList<StockPortion> Portions, decimal Quantity, decimal BaseQuantity, decimal ListPrice,
        decimal UnitPrice, bool PriceChanged, decimal? Mrp, decimal DiscountPercent, decimal? DiscountAmount);

    /// <summary>Part of a line's stock, in the base unit, from one batch (null: stock held without a batch).</summary>
    private sealed record StockPortion(Guid? BatchId, decimal BaseQuantity);

    private async Task<Result<List<PlannedLine>>> PlanLinesAsync(
        IReadOnlyList<InvoiceLineRequest> lines, Dictionary<Guid, StockProduct> products, AccessibleWarehouse warehouse, SalesSettings settings,
        IReadOnlySet<string> effective, FieldErrors errors, OfflineSale? offline, List<string> warnings, CancellationToken ct)
    {
        var accepted = offline?.ManagerAccepted == true;
        var batchOn = await features.IsEnabledAsync(FeatureCodes.BatchTracking, ct).ConfigureAwait(false);
        var today = await time.TodayAsync(ct).ConfigureAwait(false);
        var batchProducts = products.Values.Where(p => batchOn && p.IsBatchTracked).Select(p => p.Product.Id).ToList();
        var batches = await StockLines.LoadBatchesAsync(db, batchProducts, ct).ConfigureAwait(false);
        var batchStock = await db.StockBalances.AsNoTracking()
            .Where(b => b.WarehouseId == warehouse.Id && batchProducts.Contains(b.ProductId))
            .ToListAsync(ct).ConfigureAwait(false);
        // What is left in each balance as earlier lines of this bill take their share (read before the posting locks the
        // rows; the posting checks again and refuses a shortage).
        var left = batchStock.ToDictionary(b => (b.ProductId, b.BatchId), b => b.Available);
        var canOverride = effective.Contains(PermissionCodes.SalesPriceOverride);
        var canDiscount = effective.Contains(PermissionCodes.SalesDiscountAboveLimit);

        var planned = new List<PlannedLine>();
        for (var i = 0; i < lines.Count; i++)
        {
            var line = lines[i];
            var field = $"lines[{i}]";
            // Offline, the sale already happened: a product archived since the phone synced is still sold, with a warning.
            if (!products.TryGetValue(line.ProductId, out var product) || (product.Product.Status != ProductStatus.Active && offline is null))
            {
                errors.Add($"{field}.productId", "This product was not found or is not active.");
                continue;
            }

            if (product.Product.Status != ProductStatus.Active)
            {
                warnings.Add($"{product.Product.Name} was archived after the phone last synced.");
            }

            var unit = product.UnitFor(line.UnitId);
            if (unit is null)
            {
                errors.Add($"{field}.unitId", $"{product.Product.Name} is not sold in this unit.");
                continue;
            }

            if (line.Quantity <= 0 || decimal.Round(line.Quantity, unit.DecimalPlaces) != line.Quantity)
            {
                errors.Add($"{field}.quantity", unit.DecimalPlaces == 0 ? "Enter a whole quantity above zero." : $"Enter a quantity above zero with at most {unit.DecimalPlaces} decimals.");
                continue;
            }

            var baseQuantity = decimal.Round(line.Quantity * unit.Factor, StockMath.QuantityDecimals, MidpointRounding.AwayFromZero);
            var saleUnit = SaleUnitOf(product, unit);
            var price = line.UnitPrice ?? saleUnit.Price;
            if (price < 0 || decimal.Round(price, BillCalculator.PriceDecimals) != price)
            {
                errors.Add($"{field}.unitPrice", "Enter a price of zero or more, with at most 2 decimals.");
                continue;
            }

            // Offline: the price the phone showed is the list price (it is what the customer paid), even if it changed since.
            var listPrice = saleUnit.Price;
            if (offline is not null && i < offline.SeenPrices.Count && offline.SeenPrices[i] is { } seen && seen != listPrice)
            {
                warnings.Add($"{product.Product.Name}: the price was {InvoiceViews.Money(seen)} on the phone and is {InvoiceViews.Money(listPrice)} now. The phone's price is kept.");
                listPrice = seen;
            }

            var changed = price != listPrice;
            var belowMin = saleUnit.MinPrice is { } min && price < min;
            if ((belowMin || (changed && !settings.AllowPriceEdit)) && !canOverride && !accepted)
            {
                return Error.Forbidden(ErrorCodes.PermissionDenied,
                    belowMin ? $"{product.Product.Name}: the price is below the minimum selling price." : $"{product.Product.Name}: you may not change the selling price.",
                    new Dictionary<string, object?> { ["permission"] = PermissionCodes.SalesPriceOverride, ["line"] = i });
            }

            if (saleUnit.Mrp is { } mrp && product.Product.PriceIncludesTax && price > mrp)
            {
                errors.Add($"{field}.unitPrice", $"The price cannot be above the MRP ({InvoiceViews.Money(mrp)}).");
                continue;
            }

            var percent = line.DiscountPercent ?? 0;
            var amount = line.DiscountAmount;
            if (percent is < 0 or > 100 || decimal.Round(percent, BillCalculator.DiscountPercentDecimals) != percent || amount < 0 || (amount is { } a && decimal.Round(a, 2) != a))
            {
                errors.Add($"{field}.discount", "Enter a discount from 0 to 100% or an amount with at most 2 decimals.");
                continue;
            }

            var gross = decimal.Round(line.Quantity * price, 2, MidpointRounding.AwayFromZero);
            var effectivePercent = amount is { } off ? (gross == 0 ? 0 : off * 100 / gross) : percent;
            if (effectivePercent > settings.DiscountLimitPercent && !canDiscount && !accepted)
            {
                return DiscountDenied(settings, i);
            }

            var productId = product.Product.Id;
            Guid? batchId = null;
            List<StockPortion> portions = [new StockPortion(null, baseQuantity)];
            if (batchOn && product.IsBatchTracked)
            {
                if (line.BatchId is { } chosen)
                {
                    if (!batches.TryGetValue(chosen, out var batch) || batch.ProductId != product.Product.Id)
                    {
                        errors.Add($"{field}.batchId", "This batch does not belong to the product.");
                        continue;
                    }

                    if (batch.ExpiryDate is { } expiry && expiry < today)
                    {
                        errors.Add($"{field}.batchId", $"Batch {batch.BatchNo} expired on {expiry:dd MMM yyyy} and cannot be sold.");
                        continue;
                    }

                    batchId = chosen;
                    portions = [new StockPortion(chosen, baseQuantity)];
                    left[(productId, chosen)] = left.GetValueOrDefault((productId, chosen)) - baseQuantity;
                }
                else
                {
                    portions = Allocate(productId, baseQuantity, batchStock, batches, left, today);
                    batchId = portions is [{ BatchId: { } only }] ? only : null;
                }
            }

            var mrpOfBatch = batchId is { } b2 && batches[b2].Mrp is { } bm ? decimal.Round(bm * unit.Factor, 2, MidpointRounding.AwayFromZero) : saleUnit.Mrp;
            planned.Add(new PlannedLine(product, unit, batchId, portions, line.Quantity, baseQuantity, listPrice, price, changed, mrpOfBatch,
                amount is null ? percent : 0, amount));
        }

        return planned;
    }

    /// <summary>
    /// Where a batch-tracked line takes its stock when no batch is chosen: unexpired batches, earliest expiry first, then
    /// stock held without a batch (recorded before batch tracking was switched on). Whatever is still missing is put on
    /// the no-batch stock, so the posting refuses it as a shortage unless the business allows stock below zero.
    /// </summary>
    private static List<StockPortion> Allocate(
        Guid productId, decimal needed, List<StockBalance> stock, Dictionary<Guid, ProductBatch> batches, Dictionary<(Guid, Guid?), decimal> left, DateOnly today)
    {
        var order = stock
            .Where(s => s.ProductId == productId && s.BatchId is { } id && batches.TryGetValue(id, out var batch) && (batch.ExpiryDate is null || batch.ExpiryDate >= today))
            .Select(s => batches[s.BatchId!.Value])
            .OrderBy(b => b.ExpiryDate ?? DateOnly.MaxValue).ThenBy(b => b.BatchNo, StringComparer.Ordinal)
            .Select(b => (Guid?)b.Id)
            .Append(null);

        var portions = new List<StockPortion>();
        foreach (var batchId in order)
        {
            var available = left.GetValueOrDefault((productId, batchId));
            var take = Math.Min(available, needed);
            if (take <= 0)
            {
                continue;
            }

            portions.Add(new StockPortion(batchId, take));
            left[(productId, batchId)] = available - take;
            needed -= take;
            if (needed == 0)
            {
                return portions;
            }
        }

        if (portions.Count > 0 && portions[^1].BatchId is null)
        {
            portions[^1] = portions[^1] with { BaseQuantity = portions[^1].BaseQuantity + needed };
        }
        else
        {
            portions.Add(new StockPortion(null, needed));
        }

        left[(productId, null)] = left.GetValueOrDefault((productId, null)) - needed;
        return portions;
    }

    /// <summary>Price, minimum and MRP of a product in a unit: the unit's own price, else the base price × factor.</summary>
    private static SaleUnit SaleUnitOf(StockProduct product, StockUnit unit)
    {
        var p = product.Product;
        var own = p.Units.FirstOrDefault(u => u.UnitId == unit.UnitId);
        var factor = unit.Factor;
        var price = own?.SellingPrice ?? decimal.Round(p.SellingPrice * factor, 2, MidpointRounding.AwayFromZero);
        var min = p.MinSellingPrice is { } m ? decimal.Round(m * factor, 2, MidpointRounding.AwayFromZero) : (decimal?)null;
        var mrp = p.Mrp is { } r ? decimal.Round(r * factor, 2, MidpointRounding.AwayFromZero) : (decimal?)null;
        return new SaleUnit(unit.UnitId, unit.Code, unit.DecimalPlaces, factor, price, min, mrp, own?.IsDefaultSale ?? false);
    }

    /// <summary>The units a product is sold in, with prices (also sent to phones by the offline download).</summary>
    internal static List<SaleUnit> SaleUnits(StockProduct product)
    {
        var units = new List<SaleUnit> { SaleUnitOf(product, product.BaseUnit) };
        units.AddRange(product.Units.Values.Where(u => u.UnitId != product.BaseUnit.UnitId).OrderBy(u => u.Factor).Select(u => SaleUnitOf(product, u)));
        if (!units.Any(u => u.IsDefault))
        {
            units[0] = units[0] with { IsDefault = true };
        }

        return units;
    }

    private static Error DiscountDenied(SalesSettings settings, int? line = null) => Error.Forbidden(
        ErrorCodes.PermissionDenied,
        $"Discounts above {settings.DiscountLimitPercent:0.##}% need a manager's permission.",
        new Dictionary<string, object?> { ["permission"] = PermissionCodes.SalesDiscountAboveLimit, ["line"] = line });

    private async Task<List<PaymentMethod>> MethodsAsync(CancellationToken ct) =>
        await db.PaymentMethods.AsNoTracking().Where(m => m.IsActive && m.DefaultAccountId != null).OrderBy(m => m.SortOrder)
            .ToListAsync(ct).ConfigureAwait(false);

    private async Task<bool> CanCancelAsync(CancellationToken ct) =>
        await permissions.HasAsync(PermissionCodes.SalesInvoiceCancel, ct).ConfigureAwait(false);

    private async Task<InvoiceView?> FindByClientTxnAsync(Guid clientTxnId, CancellationToken ct)
    {
        var id = await db.SalesInvoices.AsNoTracking().Where(i => i.ClientTransactionId == clientTxnId).Select(i => (Guid?)i.Id)
            .FirstOrDefaultAsync(ct).ConfigureAwait(false);
        return id is { } found ? await views.BuildAsync(found, await CanCancelAsync(ct).ConfigureAwait(false), ct).ConfigureAwait(false) : null;
    }

    /// <summary>Drops everything this request staged; the caller's transaction is disposed without commit (rollback).</summary>
    private Error Rollback(Error error)
    {
        db.ChangeTracker.Clear();
        return error;
    }

    private static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private static string Truncate(string value, int max) => value.Length <= max ? value : value[..max];
}
