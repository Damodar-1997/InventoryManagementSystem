using Inventory.Application.Abstractions;
using Inventory.Application.Authorization;
using Inventory.Application.Features;
using Inventory.Application.Stock;
using Inventory.Domain.Authorization;
using Inventory.Domain.Catalog;
using Inventory.Domain.Documents;
using Inventory.Domain.Features;
using Inventory.Domain.Stock;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared;
using Inventory.Shared.Paging;
using Inventory.Shared.Results;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Stock;

/// <summary>
/// Physical stock counts (docs/design/04 §1.8): start a count for a warehouse (optionally one category), which
/// snapshots the book quantity of every product on the sheet; staff enter what they counted (several people at once,
/// line by line); posting moves stock by counted − book quantity at the start, and lists products that moved while
/// the count was open so their variance can be checked.
/// </summary>
internal sealed class StockCountService(
    InventoryDbContext db,
    IStockPostingService posting,
    IPermissionService permissions,
    IFeatureGate features,
    WarehouseAccess warehouses,
    DocumentNumbers numbers,
    TenantTime time,
    AdjustmentViews views,
    IAuditTrail audit,
    ITenantContext context,
    IClock clock) : IStockCountService
{
    public const int MaxSheetLines = 20_000;
    public const int MaxEntriesPerSave = 500;

    public async Task<Result<AdjustmentCreated>> StartAsync(StartCountRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var allowed = await permissions.EnsureAsync(PermissionCodes.InventoryCount, cancellationToken).ConfigureAwait(false);
        if (allowed.IsFailure)
        {
            return allowed.Error!;
        }

        if (request.RequestId is { } requestId
            && await db.StockAdjustments.AsNoTracking().Where(a => a.RequestId == requestId).Select(a => (Guid?)a.Id).FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false) is { } existingId)
        {
            return new AdjustmentCreated((await views.BuildAsync(existingId, includeLines: false, cancellationToken).ConfigureAwait(false))!, Created: false);
        }

        var errors = new FieldErrors();
        var warehouse = request.WarehouseId is { } warehouseId ? await warehouses.FindAsync(warehouseId, cancellationToken).ConfigureAwait(false) : null;
        errors.AddIf(warehouse is null, "warehouseId", "Choose the warehouse to count.");
        List<Guid>? categoryIds = null;
        if (request.CategoryId is { } categoryId)
        {
            categoryIds = await db.Categories.Where(c => c.Id == categoryId || c.ParentId == categoryId).Select(c => c.Id)
                .ToListAsync(cancellationToken).ConfigureAwait(false);
            errors.AddIf(!categoryIds.Contains(categoryId), "categoryId", "Choose a category.");
        }

        var reason = request.Reason?.Trim();
        errors.AddIf(reason?.Length > StockAdjustment.ReasonMaxLength, "reason", $"Use at most {StockAdjustment.ReasonMaxLength} characters.");
        if (!errors.IsEmpty)
        {
            return errors.ToError();
        }

        var batchOn = await features.IsEnabledAsync(FeatureCodes.BatchTracking, cancellationToken).ConfigureAwait(false);
        var products = db.Products.AsNoTracking().Where(p => p.Status != ProductStatus.Archived);
        if (categoryIds is not null)
        {
            products = products.Where(p => p.CategoryId != null && categoryIds.Contains(p.CategoryId.Value));
        }

        var sheet = await products.OrderBy(p => p.Name).ThenBy(p => p.Id)
            .Select(p => new { p.Id, Batched = p.TrackingMode == TrackingMode.Batch })
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        var productIds = sheet.Select(p => p.Id).ToList();
        var balances = await db.StockBalances.AsNoTracking()
            .Where(b => b.WarehouseId == warehouse!.Id && productIds.Contains(b.ProductId))
            .Select(b => new { b.ProductId, b.BatchId, b.QtyOnHand })
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        var byProduct = balances.ToLookup(b => b.ProductId);

        var lines = new List<(Guid ProductId, Guid? BatchId, decimal SystemQty)>();
        foreach (var product in sheet)
        {
            if (batchOn && product.Batched)
            {
                lines.AddRange(byProduct[product.Id].Where(b => b.BatchId is not null && b.QtyOnHand != 0).Select(b => (product.Id, b.BatchId, b.QtyOnHand)));
            }
            else
            {
                lines.Add((product.Id, null, byProduct[product.Id].Where(b => b.BatchId is null).Sum(b => b.QtyOnHand)));
            }
        }

        if (lines.Count > MaxSheetLines)
        {
            return FieldErrors.For("categoryId", $"This count would have {lines.Count:N0} lines. Count one category at a time (at most {MaxSheetLines:N0} lines).");
        }

        var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        await using (transaction.ConfigureAwait(false))
        {
            var now = clock.UtcNow;
            var today = await time.TodayAsync(cancellationToken).ConfigureAwait(false);
            var number = await numbers.NextAsync(DocumentTypes.StockAdjustment, StockAdjustmentService.NumberCode, today, cancellationToken).ConfigureAwait(false);
            var count = StockAdjustment.Create(number, warehouse!.Id, AdjustmentType.PhysicalCount, today, reason, request.CategoryId, request.RequestId, now);
            foreach (var (productId, batchId, systemQty) in lines)
            {
                count.AddItem(new StockAdjustmentItemData(productId, batchId, null, null, 1m, 0m, null, systemQty), now);
            }

            db.StockAdjustments.Add(count);
            audit.Record(AuditActions.StockCountStarted, "stock_adjustment", count.Id, newValues: new { count.AdjustmentNo, count.WarehouseId, request.CategoryId, Lines = lines.Count });
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
            db.ChangeTracker.Clear();
            return new AdjustmentCreated((await views.BuildAsync(count.Id, includeLines: false, cancellationToken).ConfigureAwait(false))!, Created: true);
        }
    }

    public async Task<Result<CountLinesPage>> ListLinesAsync(Guid id, CountLineQuery query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var count = await FindCountAsync(id, cancellationToken).ConfigureAwait(false);
        if (count is null)
        {
            return Error.NotFound("The stock count");
        }

        var page = new PageRequest(query.Page, query.PageSize ?? 100);
        var items = db.StockAdjustmentItems.AsNoTracking().Where(i => i.AdjustmentId == id);
        var progress = await ProgressAsync(items, cancellationToken).ConfigureAwait(false);
        items = (query.Filter?.Trim().ToUpperInvariant()) switch
        {
            "COUNTED" => items.Where(i => i.CountedQty != null),
            "UNCOUNTED" => items.Where(i => i.CountedQty == null),
            "VARIANCE" => items.Where(i => i.CountedQty != null && i.CountedQty != (i.SystemQty ?? 0)),
            _ => items,
        };

        if (!string.IsNullOrWhiteSpace(query.Q))
        {
            var matching = await Catalog.ProductSearch.ApplyAsync(db, db.Products.AsNoTracking(), query.Q, cancellationToken).ConfigureAwait(false);
            var ids = matching.Select(p => p.Id);
            items = items.Where(i => ids.Contains(i.ProductId));
        }

        var total = await items.LongCountAsync(cancellationToken).ConfigureAwait(false);
        var canSeeCost = await views.CanSeeCostAsync(cancellationToken).ConfigureAwait(false);
        var lines = await views.LinesAsync(items.OrderBy(i => i.LineNo).Skip(page.Skip).Take(page.PageSize), canSeeCost, cancellationToken).ConfigureAwait(false);
        return new CountLinesPage(progress, new PagedResult<AdjustmentLineView>(lines, page.Page, page.PageSize, total));
    }

    public async Task<Result<CountProgress>> UpdateAsync(Guid id, UpdateCountRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var allowed = await permissions.EnsureAsync(PermissionCodes.InventoryCount, cancellationToken).ConfigureAwait(false);
        if (allowed.IsFailure)
        {
            return allowed.Error!;
        }

        var entries = request.Entries ?? [];
        if (entries.Count == 0 || entries.Count > MaxEntriesPerSave)
        {
            return FieldErrors.For("entries", $"Send between 1 and {MaxEntriesPerSave} counted lines.");
        }

        if (await FindCountAsync(id, cancellationToken).ConfigureAwait(false) is null)
        {
            return Error.NotFound("The stock count");
        }

        var batchOn = await features.IsEnabledAsync(FeatureCodes.BatchTracking, cancellationToken).ConfigureAwait(false);
        var products = await StockLines.LoadProductsAsync(db, entries.Where(e => e.ProductId is not null).Select(e => e.ProductId!.Value), cancellationToken).ConfigureAwait(false);
        var batches = await StockLines.LoadBatchesAsync(db, products.Keys, cancellationToken).ConfigureAwait(false);
        var errors = new FieldErrors();
        for (var i = 0; i < entries.Count; i++)
        {
            var entry = entries[i];
            var at = $"entries[{i}].";
            if (entry.ProductId is not { } productId || !products.TryGetValue(productId, out var product) || product.Product.Status == ProductStatus.Archived)
            {
                errors.Add(at + "productId", "Choose a product.");
                continue;
            }

            var batched = batchOn && product.IsBatchTracked;
            if (batched && (entry.BatchId is not { } batchId || !batches.TryGetValue(batchId, out var batch) || batch.ProductId != productId))
            {
                errors.Add(at + "batchId", "Choose the batch you counted.");
            }
            else if (!batched && entry.BatchId is not null)
            {
                errors.Add(at + "batchId", "This product is not tracked by batch.");
            }

            if (entry.CountedQty is { } counted && (counted < 0 || counted > StockMath.MaxQuantity || !StockMath.HasAtMostDecimals(counted, product.BaseUnit.DecimalPlaces)))
            {
                errors.Add(at + "countedQty", counted < 0 ? "Enter zero or more." : $"Use at most {product.BaseUnit.DecimalPlaces} decimals for {product.BaseUnit.Code}.");
            }
        }

        if (!errors.IsEmpty)
        {
            return errors.ToError();
        }

        var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        await using (transaction.ConfigureAwait(false))
        {
            var count = await LockAsync(id, cancellationToken).ConfigureAwait(false);
            if (count.Status != AdjustmentStatus.Draft)
            {
                return Error.Conflict(ErrorCodes.InvalidStatusTransition, "This count is no longer open.");
            }

            var keys = entries.Select(e => e.ProductId!.Value).Distinct().ToList();
            var existing = await db.StockAdjustmentItems.Where(i => i.AdjustmentId == id && keys.Contains(i.ProductId))
                .ToListAsync(cancellationToken).ConfigureAwait(false);
            var nextLine = await db.StockAdjustmentItems.Where(i => i.AdjustmentId == id).MaxAsync(i => (int?)i.LineNo, cancellationToken).ConfigureAwait(false) ?? 0;
            var now = clock.UtcNow;
            foreach (var entry in entries)
            {
                var line = existing.FirstOrDefault(i => i.ProductId == entry.ProductId && i.BatchId == entry.BatchId);
                if (line is null)
                {
                    // Found on the shelf but not on the sheet: add it with the book quantity it has now.
                    var book = await db.StockBalances.AsNoTracking()
                        .Where(b => b.WarehouseId == count.WarehouseId && b.ProductId == entry.ProductId && b.BatchId == entry.BatchId)
                        .Select(b => (decimal?)b.QtyOnHand).FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false) ?? 0;
                    line = count.AddLine(++nextLine, new StockAdjustmentItemData(entry.ProductId!.Value, entry.BatchId, null, null, 1m, 0m, null, book), now);
                    db.StockAdjustmentItems.Add(line);
                    existing.Add(line);
                }

                line.SetCounted(entry.CountedQty);
            }

            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        }

        return await ProgressAsync(db.StockAdjustmentItems.AsNoTracking().Where(i => i.AdjustmentId == id), cancellationToken).ConfigureAwait(false);
    }

    public async Task<Result<CountPosted>> PostAsync(Guid id, CancellationToken cancellationToken)
    {
        var allowed = await permissions.EnsureAsync(PermissionCodes.InventoryCount, cancellationToken).ConfigureAwait(false);
        if (allowed.IsFailure)
        {
            return allowed.Error!;
        }

        if (await FindCountAsync(id, cancellationToken).ConfigureAwait(false) is null)
        {
            return Error.NotFound("The stock count");
        }

        List<MovedDuringCount> moved;
        var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        await using (transaction.ConfigureAwait(false))
        {
            var count = await LockAsync(id, cancellationToken).ConfigureAwait(false);
            if (count.Status != AdjustmentStatus.Draft)
            {
                return Error.Conflict(ErrorCodes.InvalidStatusTransition, "This count has already been posted or discarded.");
            }

            var lines = await db.StockAdjustmentItems.Where(i => i.AdjustmentId == id && i.CountedQty != null)
                .OrderBy(i => i.LineNo).ToListAsync(cancellationToken).ConfigureAwait(false);
            if (lines.Count == 0)
            {
                return Error.Rule(ErrorCodes.ValidationFailed, "Enter at least one counted quantity before posting.");
            }

            var changed = lines.Where(l => l.Variance is not 0).ToList();
            var now = clock.UtcNow;
            var movements = changed.Select(l => new StockMovementRequest(
                count.WarehouseId, l.ProductId, l.BatchId, l.Variance!.Value, null, StockTxnType.PhysicalCount, ReferenceLineId: l.Id)).ToList();
            var posted = await posting.PostAsync(
                new StockPostingRequest(StockReferenceTypes.StockAdjustment, id, count.AdjustmentNo, count.Reason ?? "Physical count", now, movements),
                cancellationToken).ConfigureAwait(false);
            if (posted.IsFailure)
            {
                db.ChangeTracker.Clear();
                return posted.Error!;
            }

            foreach (var (line, movement) in changed.Zip(posted.Value!))
            {
                line.RecordPosting(movement.Quantity, movement.UnitCost);
            }

            var countedProducts = lines.Select(l => l.ProductId).Distinct().ToList();
            moved = await db.StockTransactions.AsNoTracking()
                .Where(t => t.WarehouseId == count.WarehouseId && t.CreatedAt > count.CreatedAt && countedProducts.Contains(t.ProductId)
                    && !(t.ReferenceType == StockReferenceTypes.StockAdjustment && t.ReferenceId == id))
                .GroupBy(t => t.ProductId)
                .Select(g => new { ProductId = g.Key, Quantity = g.Sum(t => t.Quantity) })
                .Join(db.Products, g => g.ProductId, p => p.Id, (g, p) => new MovedDuringCount(p.Id, p.Sku, p.Name, g.Quantity))
                .ToListAsync(cancellationToken).ConfigureAwait(false);

            count.MarkPosted(context.UserId, now);
            audit.Record(AuditActions.StockCountPosted, "stock_adjustment", id, newValues: new { count.AdjustmentNo, Counted = lines.Count, Changed = changed.Count });
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        }

        db.ChangeTracker.Clear();
        return new CountPosted((await views.BuildAsync(id, includeLines: false, cancellationToken).ConfigureAwait(false))!, moved);
    }

    public async Task<Result<AdjustmentView>> DiscardAsync(Guid id, CancelAdjustmentRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var allowed = await permissions.EnsureAsync(PermissionCodes.InventoryCount, cancellationToken).ConfigureAwait(false);
        if (allowed.IsFailure)
        {
            return allowed.Error!;
        }

        if (await FindCountAsync(id, cancellationToken).ConfigureAwait(false) is null)
        {
            return Error.NotFound("The stock count");
        }

        var reason = request.Reason?.Trim();
        if (string.IsNullOrEmpty(reason) || reason.Length > StockAdjustment.ReasonMaxLength)
        {
            return FieldErrors.For("reason", "Say why this count is being discarded.");
        }

        var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        await using (transaction.ConfigureAwait(false))
        {
            var count = await LockAsync(id, cancellationToken).ConfigureAwait(false);
            if (count.Status != AdjustmentStatus.Draft)
            {
                return Error.Conflict(ErrorCodes.InvalidStatusTransition, "Only an open count can be discarded. Cancel a posted count instead.");
            }

            count.MarkCancelled(reason, context.UserId, clock.UtcNow);
            audit.Record(AuditActions.StockCountDiscarded, "stock_adjustment", id, newValues: new { count.AdjustmentNo, Reason = reason });
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        }

        db.ChangeTracker.Clear();
        return (await views.BuildAsync(id, includeLines: false, cancellationToken).ConfigureAwait(false))!;
    }

    private async Task<StockAdjustment?> FindCountAsync(Guid id, CancellationToken ct)
    {
        var count = await db.StockAdjustments.AsNoTracking().FirstOrDefaultAsync(a => a.Id == id && a.Type == AdjustmentType.PhysicalCount, ct).ConfigureAwait(false);
        return count is not null && await warehouses.FindAsync(count.WarehouseId, ct).ConfigureAwait(false) is not null ? count : null;
    }

    private async Task<StockAdjustment> LockAsync(Guid id, CancellationToken ct)
    {
        await db.Database.ExecuteSqlAsync($"SELECT 1 FROM inventory.stock_adjustments WHERE id = {id} FOR UPDATE", ct).ConfigureAwait(false);
        return await db.StockAdjustments.FirstAsync(a => a.Id == id, ct).ConfigureAwait(false);
    }

    private static async Task<CountProgress> ProgressAsync(IQueryable<StockAdjustmentItem> items, CancellationToken ct)
    {
        var stats = await items.GroupBy(_ => 1).Select(g => new
        {
            Lines = g.Count(),
            Counted = g.Count(i => i.CountedQty != null),
            Variance = g.Count(i => i.CountedQty != null && i.CountedQty != (i.SystemQty ?? 0)),
        }).FirstOrDefaultAsync(ct).ConfigureAwait(false);
        return new CountProgress(stats?.Lines ?? 0, stats?.Counted ?? 0, stats?.Variance ?? 0);
    }
}
