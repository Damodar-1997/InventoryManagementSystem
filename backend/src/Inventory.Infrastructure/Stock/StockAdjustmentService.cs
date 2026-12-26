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
/// Opening stock, stock in and out, damage, expiry write-off and corrections. A document is validated, numbered and
/// posted in one transaction; it is never edited afterwards, only cancelled, which posts the reversing movements.
/// Each type needs its own permission, checked here whatever the client shows.
/// </summary>
internal sealed class StockAdjustmentService(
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
    IClock clock) : IStockAdjustmentService
{
    public const string NumberCode = "ADJ";

    public async Task<Result<PagedResult<AdjustmentListItem>>> ListAsync(AdjustmentListQuery query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var page = new PageRequest(query.Page, query.PageSize);
        var scope = await warehouses.ScopeAsync(query.WarehouseId, cancellationToken).ConfigureAwait(false);
        if (scope is null)
        {
            return Error.NotFound("The warehouse");
        }

        var docs = db.StockAdjustments.AsNoTracking().Where(a => scope.Contains(a.WarehouseId));
        if (query.Type is not null)
        {
            if (StockNames.ParseAdjustmentType(query.Type) is not { } type)
            {
                return FieldErrors.For("type", "Unknown adjustment type.");
            }

            docs = docs.Where(a => a.Type == type);
        }

        if (query.Status is not null)
        {
            if (StockNames.ParseAdjustmentStatus(query.Status) is not { } status)
            {
                return FieldErrors.For("status", "Unknown status.");
            }

            docs = docs.Where(a => a.Status == status);
        }

        if (query.From is { } from)
        {
            docs = docs.Where(a => a.AdjustmentDate >= from);
        }

        if (query.To is { } to)
        {
            docs = docs.Where(a => a.AdjustmentDate <= to);
        }

        if (!string.IsNullOrWhiteSpace(query.Q))
        {
            var pattern = Catalog.ProductSearch.ContainsPattern(query.Q.Trim());
            docs = docs.Where(a => EF.Functions.ILike(a.AdjustmentNo, pattern, "\\") || (a.Reason != null && EF.Functions.ILike(a.Reason, pattern, "\\")));
        }

        var total = await docs.LongCountAsync(cancellationToken).ConfigureAwait(false);
        var rows = await docs.OrderByDescending(a => a.CreatedAt).ThenByDescending(a => a.Id).Skip(page.Skip).Take(page.PageSize)
            .Select(a => new
            {
                a.Id,
                a.AdjustmentNo,
                a.Type,
                a.Status,
                a.AdjustmentDate,
                a.WarehouseId,
                a.Reason,
                Lines = a.Items.Count,
                a.CreatedAt,
                CreatedBy = db.Users.Where(u => u.Id == a.CreatedBy).Select(u => u.FullName).FirstOrDefault(),
            })
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        var names = (await warehouses.ListAsync(cancellationToken).ConfigureAwait(false)).ToDictionary(w => w.Id, w => w.Name);
        var items = rows.Select(r => new AdjustmentListItem(
            r.Id, r.AdjustmentNo, StockNames.Of(r.Type), StockNames.Of(r.Status), r.AdjustmentDate, r.WarehouseId,
            names.GetValueOrDefault(r.WarehouseId, string.Empty), r.Reason, r.Lines, r.CreatedAt, r.CreatedBy)).ToList();
        return new PagedResult<AdjustmentListItem>(items, page.Page, page.PageSize, total);
    }

    public async Task<Result<AdjustmentView>> GetAsync(Guid id, CancellationToken cancellationToken)
    {
        var view = await views.BuildAsync(id, includeLines: true, cancellationToken).ConfigureAwait(false);
        return view is null ? Error.NotFound("The stock adjustment") : view;
    }

    public async Task<Result<AdjustmentCreated>> CreateAsync(CreateAdjustmentRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var errors = new FieldErrors();
        var type = StockNames.ParseAdjustmentType(request.Type);
        if (type is null || type == AdjustmentType.PhysicalCount)
        {
            return FieldErrors.For("type", "Choose what kind of adjustment this is.");
        }

        var allowed = await permissions.EnsureAsync(PermissionFor(type.Value), cancellationToken).ConfigureAwait(false);
        if (allowed.IsFailure)
        {
            return allowed.Error!;
        }

        if (request.RequestId is { } requestId && await FindByRequestAsync(requestId, cancellationToken).ConfigureAwait(false) is { } existing)
        {
            return new AdjustmentCreated(existing, Created: false);
        }

        var warehouse = request.WarehouseId is { } warehouseId ? await warehouses.FindAsync(warehouseId, cancellationToken).ConfigureAwait(false) : null;
        errors.AddIf(warehouse is null, "warehouseId", "Choose the warehouse.");
        var today = await time.TodayAsync(cancellationToken).ConfigureAwait(false);
        var date = request.Date ?? today;
        errors.AddIf(date > today, "date", "The date cannot be in the future.");
        var reason = request.Reason?.Trim();
        errors.AddIf(reason?.Length > StockAdjustment.ReasonMaxLength, "reason", $"Use at most {StockAdjustment.ReasonMaxLength} characters.");
        errors.AddIf(NeedsReason(type.Value) && string.IsNullOrEmpty(reason), "reason", "Say why the stock is changing.");

        var lines = request.Lines ?? [];
        if (lines.Count == 0)
        {
            errors.Add("lines", "Add at least one product.");
        }
        else if (lines.Count > StockAdjustment.MaxLines)
        {
            errors.Add("lines", $"Use at most {StockAdjustment.MaxLines} lines per document.");
        }

        if (!errors.IsEmpty)
        {
            return errors.ToError();
        }

        var plan = await PlanLinesAsync(type.Value, lines, errors, cancellationToken).ConfigureAwait(false);
        if (plan.IsFailure)
        {
            return plan.Error!;
        }

        if (!errors.IsEmpty)
        {
            return errors.ToError();
        }

        var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        await using (transaction.ConfigureAwait(false))
        {
            var now = clock.UtcNow;
            var number = await numbers.NextAsync(DocumentTypes.StockAdjustment, NumberCode, date, cancellationToken).ConfigureAwait(false);
            var adjustment = StockAdjustment.Create(number, warehouse!.Id, type.Value, date, reason, null, request.RequestId, now);
            foreach (var batch in plan.Value!.NewBatches)
            {
                db.ProductBatches.Add(batch);
            }

            if (plan.Value.NewBatches.Count > 0)
            {
                // Balance rows reference their batch, so new batches exist before stock is posted against them.
                await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
            }

            var movements = new List<StockMovementRequest>();
            foreach (var line in plan.Value.Lines)
            {
                var item = adjustment.AddItem(new StockAdjustmentItemData(
                    line.Product.Product.Id, line.BatchId, line.Unit.UnitId, line.EnteredQuantity, line.Unit.Factor, line.BaseQuantity, line.UnitCost, null), now);
                movements.Add(new StockMovementRequest(
                    warehouse.Id, line.Product.Product.Id, line.BatchId, line.BaseQuantity, line.UnitCost, StockMath.TxnTypeOf(type.Value),
                    line.Unit.UnitId, line.EnteredQuantity, line.Unit.Factor, item.Id));
            }

            var posted = await posting.PostAsync(
                new StockPostingRequest(StockReferenceTypes.StockAdjustment, adjustment.Id, number, reason, now, movements), cancellationToken).ConfigureAwait(false);
            if (posted.IsFailure)
            {
                db.ChangeTracker.Clear();
                return posted.Error!;
            }

            foreach (var (item, movement) in adjustment.Items.Zip(posted.Value!))
            {
                item.RecordPosting(movement.Quantity, movement.UnitCost);
            }

            adjustment.MarkPosted(context.UserId, now);
            db.StockAdjustments.Add(adjustment);
            audit.Record(AuditActions.StockAdjusted, "stock_adjustment", adjustment.Id, newValues: new
            {
                adjustment.AdjustmentNo,
                Type = StockNames.Of(type.Value),
                adjustment.WarehouseId,
                Lines = adjustment.Items.Count,
            });

            try
            {
                await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
                await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
            }
            catch (DbUpdateException ex) when (request.RequestId is { } retried && DbErrors.IsUniqueViolation(ex, "ux_stock_adjustments_request"))
            {
                // The same submission arrived twice at the same moment: the other one posted it.
                db.ChangeTracker.Clear();
                await transaction.RollbackAsync(cancellationToken).ConfigureAwait(false);
                var other = await FindByRequestAsync(retried, cancellationToken).ConfigureAwait(false);
                return other is null ? throw new InvalidOperationException("Duplicate request without a document.", ex) : new AdjustmentCreated(other, Created: false);
            }

            db.ChangeTracker.Clear();
            var view = await views.BuildAsync(adjustment.Id, includeLines: true, cancellationToken).ConfigureAwait(false);
            return new AdjustmentCreated(view!, Created: true);
        }
    }

    public async Task<Result<AdjustmentView>> CancelAsync(Guid id, CancelAdjustmentRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var adjustment = await db.StockAdjustments.AsNoTracking().FirstOrDefaultAsync(a => a.Id == id, cancellationToken).ConfigureAwait(false);
        if (adjustment is null || await warehouses.FindAsync(adjustment.WarehouseId, cancellationToken).ConfigureAwait(false) is null)
        {
            return Error.NotFound("The stock adjustment");
        }

        var allowed = await permissions.EnsureAsync(PermissionFor(adjustment.Type), cancellationToken).ConfigureAwait(false);
        if (allowed.IsFailure)
        {
            return allowed.Error!;
        }

        var reason = request.Reason?.Trim();
        if (string.IsNullOrEmpty(reason))
        {
            return FieldErrors.For("reason", "Say why this document is being cancelled.");
        }

        if (reason.Length > StockAdjustment.ReasonMaxLength)
        {
            return FieldErrors.For("reason", $"Use at most {StockAdjustment.ReasonMaxLength} characters.");
        }

        var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        await using (transaction.ConfigureAwait(false))
        {
            var current = await LockAsync(id, cancellationToken).ConfigureAwait(false);
            if (current.Status != AdjustmentStatus.Posted)
            {
                return Error.Conflict(ErrorCodes.InvalidStatusTransition, current.Status == AdjustmentStatus.Cancelled
                    ? "This document is already cancelled."
                    : "Only posted documents can be cancelled. Discard a count that is still open.");
            }

            var originals = await db.StockTransactions.AsNoTracking()
                .Where(t => t.ReferenceType == StockReferenceTypes.StockAdjustment && t.ReferenceId == id && t.ReversalOfId == null)
                .OrderBy(t => t.Id).ToListAsync(cancellationToken).ConfigureAwait(false);
            var now = clock.UtcNow;
            var movements = originals.Select(t => new StockMovementRequest(
                t.WarehouseId, t.ProductId, t.BatchId, -t.Quantity, t.UnitCost, t.TxnType,
                t.EnteredUnitId, t.EnteredQuantity is { } q ? -q : null, t.ConversionFactor, t.ReferenceLineId, t.Id)).ToList();
            var posted = await posting.PostAsync(
                new StockPostingRequest(StockReferenceTypes.StockAdjustment, id, current.AdjustmentNo, "Cancelled: " + reason, now, movements),
                cancellationToken).ConfigureAwait(false);
            if (posted.IsFailure)
            {
                db.ChangeTracker.Clear();
                return posted.Error!;
            }

            current.MarkCancelled(reason, context.UserId, now);
            audit.Record(AuditActions.StockAdjustmentCancelled, "stock_adjustment", id, newValues: new { current.AdjustmentNo, Reason = reason });
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        }

        db.ChangeTracker.Clear();
        return (await views.BuildAsync(id, includeLines: true, cancellationToken).ConfigureAwait(false))!;
    }

    public static string PermissionFor(AdjustmentType type) => type switch
    {
        AdjustmentType.Opening => PermissionCodes.InventoryOpeningStock,
        AdjustmentType.StockIn => PermissionCodes.InventoryStockIn,
        AdjustmentType.StockOut => PermissionCodes.InventoryStockOut,
        AdjustmentType.PhysicalCount => PermissionCodes.InventoryCount,
        _ => PermissionCodes.InventoryAdjust,
    };

    private static bool NeedsReason(AdjustmentType type) =>
        type is AdjustmentType.StockOut or AdjustmentType.Damage or AdjustmentType.Expiry or AdjustmentType.Correction;

    /// <summary>Locks the document row for the rest of the transaction and returns it tracked and fresh.</summary>
    private async Task<StockAdjustment> LockAsync(Guid id, CancellationToken ct)
    {
        await db.Database.ExecuteSqlAsync($"SELECT 1 FROM inventory.stock_adjustments WHERE id = {id} FOR UPDATE", ct).ConfigureAwait(false);
        return await db.StockAdjustments.FirstAsync(a => a.Id == id, ct).ConfigureAwait(false);
    }

    private async Task<AdjustmentView?> FindByRequestAsync(Guid requestId, CancellationToken ct)
    {
        var id = await db.StockAdjustments.AsNoTracking().Where(a => a.RequestId == requestId).Select(a => (Guid?)a.Id)
            .FirstOrDefaultAsync(ct).ConfigureAwait(false);
        return id is { } found ? await views.BuildAsync(found, includeLines: true, ct).ConfigureAwait(false) : null;
    }

    // ---- Line validation -------------------------------------------------------------------------------------------

    private sealed record PlannedLine(StockProduct Product, StockUnit Unit, decimal EnteredQuantity, decimal BaseQuantity, decimal? UnitCost, Guid? BatchId);

    private sealed record LinePlan(IReadOnlyList<PlannedLine> Lines, IReadOnlyList<ProductBatch> NewBatches);

    private async Task<Result<LinePlan>> PlanLinesAsync(AdjustmentType type, IReadOnlyList<AdjustmentLineRequest> lines, FieldErrors errors, CancellationToken ct)
    {
        var direction = StockMath.DirectionOf(type);
        var takesCost = StockMath.TakesCost(type);
        if (takesCost && lines.Any(l => l.UnitCost is not null))
        {
            var costAllowed = await permissions.EnsureAsync(PermissionCodes.ProductsCostView, ct).ConfigureAwait(false);
            if (costAllowed.IsFailure)
            {
                return costAllowed.Error!;
            }
        }

        var batchOn = await features.IsEnabledAsync(FeatureCodes.BatchTracking, ct).ConfigureAwait(false);
        var expiryOn = batchOn && await features.IsEnabledAsync(FeatureCodes.Expiry, ct).ConfigureAwait(false);
        var products = await StockLines.LoadProductsAsync(db, lines.Where(l => l.ProductId is not null).Select(l => l.ProductId!.Value), ct).ConfigureAwait(false);
        var batches = await StockLines.LoadBatchesAsync(db, products.Keys, ct).ConfigureAwait(false);
        var newBatches = new Dictionary<(Guid, string), ProductBatch>();
        var planned = new List<PlannedLine>();
        var now = clock.UtcNow;

        for (var i = 0; i < lines.Count; i++)
        {
            var line = lines[i];
            var at = $"lines[{i}].";
            if (line.ProductId is not { } productId || !products.TryGetValue(productId, out var product))
            {
                errors.Add(at + "productId", "Choose a product.");
                continue;
            }

            if (product.Product.Status == ProductStatus.Archived)
            {
                errors.Add(at + "productId", "This product is archived. Restore it before changing its stock.");
                continue;
            }

            var unit = product.UnitFor(line.UnitId);
            if (unit is null)
            {
                errors.Add(at + "unitId", "This unit is not set up for the product.");
                continue;
            }

            if (line.Quantity is not { } quantity || quantity == 0 || (direction != StockDirection.Either && quantity < 0))
            {
                errors.Add(at + "quantity", direction == StockDirection.Either ? "Enter the change, e.g. 5 or -5." : "Enter a quantity above zero.");
                continue;
            }

            if (!StockMath.HasAtMostDecimals(quantity, unit.DecimalPlaces))
            {
                errors.Add(at + "quantity", unit.DecimalPlaces == 0 ? $"{unit.Code} is counted in whole numbers." : $"Use at most {unit.DecimalPlaces} decimals for {unit.Code}.");
                continue;
            }

            var baseQty = StockMath.ToBase(Math.Abs(quantity), unit.Factor);
            if (baseQty is null || baseQty > StockMath.MaxQuantity)
            {
                errors.Add(at + "quantity", "This quantity is too precise or too large.");
                continue;
            }

            var signed = direction == StockDirection.Out || quantity < 0 ? -baseQty.Value : baseQty.Value;
            decimal? unitCost = null;
            if (takesCost)
            {
                if (line.UnitCost is { } cost)
                {
                    if (cost < 0 || cost > ProductRules.MaxAmount)
                    {
                        errors.Add(at + "unitCost", "Enter a cost of zero or more.");
                        continue;
                    }

                    unitCost = decimal.Round(cost / unit.Factor, StockMath.CostDecimals, MidpointRounding.AwayFromZero);
                }
                else
                {
                    unitCost = product.Product.PurchasePrice;
                }
            }

            var batchId = ResolveBatch(product, line, signed > 0, batchOn, expiryOn, batches, newBatches, at, errors, now);
            if (batchId is not null || !(batchOn && product.IsBatchTracked))
            {
                planned.Add(new PlannedLine(product, unit, quantity, signed, unitCost, batchId));
            }
        }

        return new LinePlan(planned, newBatches.Values.ToList());
    }

    /// <summary>
    /// The batch a line moves. Batch tracking applies to batch-tracked products while the Batch Tracking feature is on:
    /// IN lines name an existing batch or a new batch number (created with its dates); OUT lines name an existing batch.
    /// </summary>
    private static Guid? ResolveBatch(
        StockProduct product, AdjustmentLineRequest line, bool isIn, bool batchOn, bool expiryOn,
        Dictionary<Guid, ProductBatch> batches, Dictionary<(Guid, string), ProductBatch> newBatches, string at, FieldErrors errors, DateTimeOffset now)
    {
        var tracked = batchOn && product.IsBatchTracked;
        if (!tracked)
        {
            if (line.BatchId is not null || !string.IsNullOrWhiteSpace(line.BatchNo))
            {
                errors.Add(at + "batchNo", "This product is not tracked by batch.");
            }

            return null;
        }

        if (line.BatchId is { } batchId)
        {
            if (!batches.TryGetValue(batchId, out var batch) || batch.ProductId != product.Product.Id)
            {
                errors.Add(at + "batchId", "Choose a batch of this product.");
                return null;
            }

            return batch.Id;
        }

        if (ProductBatch.ValidateBatchNo(line.BatchNo) is { } batchError)
        {
            errors.Add(at + "batchNo", isIn ? batchError : "Choose the batch the stock comes from.");
            return null;
        }

        var number = ProductBatch.Normalize(line.BatchNo!);
        var known = batches.Values.FirstOrDefault(b => b.ProductId == product.Product.Id && b.BatchNo == number);
        if (known is not null)
        {
            return known.Id;
        }

        if (!isIn)
        {
            errors.Add(at + "batchNo", "There is no stock of this batch.");
            return null;
        }

        if (newBatches.TryGetValue((product.Product.Id, number), out var pending))
        {
            return pending.Id;
        }

        var expiry = expiryOn && product.Product.TrackExpiry ? line.ExpiryDate : null;
        if (expiryOn && product.Product.TrackExpiry && expiry is null)
        {
            errors.Add(at + "expiryDate", "Enter the expiry date of this batch.");
            return null;
        }

        if (ProductBatch.ValidateDates(line.MfgDate, expiry) is { } dateError)
        {
            errors.Add(at + "expiryDate", dateError);
            return null;
        }

        var created = ProductBatch.Create(product.Product.Id, number, line.MfgDate, expiry, null, now);
        newBatches[(product.Product.Id, number)] = created;
        return created.Id;
    }
}
