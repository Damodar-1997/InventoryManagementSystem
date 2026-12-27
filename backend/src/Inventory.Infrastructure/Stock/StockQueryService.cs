using Inventory.Application.Abstractions;
using Inventory.Application.Features;
using Inventory.Application.Stock;
using Inventory.Domain.Catalog;
using Inventory.Domain.Features;
using Inventory.Domain.Stock;
using Inventory.Infrastructure.Catalog;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared;
using Inventory.Shared.Paging;
using Inventory.Shared.Results;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Stock;

/// <summary>
/// Read side of inventory: stock levels with low/out-of-stock detection, the ledger and stock card, batches and
/// expiry, settings and reconciliation. Only warehouses the user may work in are counted; costs and values only with
/// products.cost.view.
/// </summary>
internal sealed class StockQueryService(
    InventoryDbContext db,
    WarehouseAccess warehouses,
    AdjustmentViews views,
    IFeatureGate features,
    InventorySettingsStore settings,
    StockReconciler reconciler,
    TenantTime time,
    IAuditTrail audit) : IStockQueryService
{
    public const int DefaultExpiryDays = 30;

    public async Task<IReadOnlyList<WarehouseView>> ListWarehousesAsync(CancellationToken cancellationToken) =>
        (await warehouses.ListAsync(cancellationToken).ConfigureAwait(false))
            .Select(w => new WarehouseView(w.Id, w.Code, w.Name, w.BranchId, w.BranchName, w.IsDefault)).ToList();

    public Task<Result<PagedResult<StockRow>>> ListAsync(StockListQuery query, CancellationToken cancellationToken) =>
        ListCoreAsync(query, limit: null, cancellationToken);

    public async Task<Result<IReadOnlyList<StockRow>>> ListAllAsync(StockListQuery query, int limit, CancellationToken cancellationToken)
    {
        var result = await ListCoreAsync(query, limit, cancellationToken).ConfigureAwait(false);
        return result.IsSuccess ? Result<IReadOnlyList<StockRow>>.Success(result.Value.Items) : result.Error!;
    }

    /// <summary>One page of the list, or with a limit every matching row up to it.</summary>
    private async Task<Result<PagedResult<StockRow>>> ListCoreAsync(StockListQuery query, int? limit, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var scope = await warehouses.ScopeAsync(query.WarehouseId, cancellationToken).ConfigureAwait(false);
        if (scope is null)
        {
            return Error.NotFound("The warehouse");
        }

        var page = new PageRequest(query.Page, query.PageSize);
        var products = db.Products.AsNoTracking().Where(p => query.ActiveOnly == true ? p.Status == ProductStatus.Active : p.Status != ProductStatus.Archived);
        if (query.CategoryId is { } categoryId)
        {
            var ids = await db.Categories.Where(c => c.Id == categoryId || c.ParentId == categoryId).Select(c => c.Id)
                .ToListAsync(cancellationToken).ConfigureAwait(false);
            products = products.Where(p => p.CategoryId != null && ids.Contains(p.CategoryId.Value));
        }

        products = await ProductSearch.ApplyAsync(db, products, query.Q, cancellationToken).ConfigureAwait(false);
        var stock = products.Select(p => new
        {
            Product = p,
            OnHand = db.StockBalances.Where(b => b.ProductId == p.Id && scope.Contains(b.WarehouseId)).Sum(b => (decimal?)b.QtyOnHand) ?? 0,
            Reserved = db.StockBalances.Where(b => b.ProductId == p.Id && scope.Contains(b.WarehouseId)).Sum(b => (decimal?)b.QtyReserved) ?? 0,
            Value = db.StockBalances.Where(b => b.ProductId == p.Id && scope.Contains(b.WarehouseId)).Sum(b => (decimal?)(b.QtyOnHand * b.AvgUnitCost)) ?? 0,
        });

        stock = (query.Level?.Trim().ToUpperInvariant()) switch
        {
            "OUT" => stock.Where(s => s.OnHand - s.Reserved <= 0),
            "LOW" => stock.Where(s => s.OnHand - s.Reserved > 0 && s.Product.MinStockLevel != null && s.OnHand - s.Reserved <= s.Product.MinStockLevel),
            "OK" => stock.Where(s => s.OnHand - s.Reserved > 0 && (s.Product.MinStockLevel == null || s.OnHand - s.Reserved > s.Product.MinStockLevel)),
            "ATTENTION" => stock.Where(s => s.OnHand - s.Reserved <= 0 || (s.Product.MinStockLevel != null && s.OnHand - s.Reserved <= s.Product.MinStockLevel)),
            _ => stock,
        };

        var total = await stock.LongCountAsync(cancellationToken).ConfigureAwait(false);
        var descending = query.Sort?.StartsWith('-') == true;
        stock = (query.Sort?.TrimStart('-').ToUpperInvariant()) switch
        {
            "SKU" => descending ? stock.OrderByDescending(s => s.Product.Sku) : stock.OrderBy(s => s.Product.Sku),
            "PRIORITY" => stock.OrderBy(s => s.Product.PriorityOrder ?? 0).ThenBy(s => s.Product.Name).ThenBy(s => s.Product.Id),
            "STOCK" => descending ? stock.OrderByDescending(s => s.OnHand).ThenBy(s => s.Product.Name) : stock.OrderBy(s => s.OnHand).ThenBy(s => s.Product.Name),
            "VALUE" => descending ? stock.OrderByDescending(s => s.Value).ThenBy(s => s.Product.Name) : stock.OrderBy(s => s.Value).ThenBy(s => s.Product.Name),
            _ => descending ? stock.OrderByDescending(s => s.Product.Name).ThenBy(s => s.Product.Id) : stock.OrderBy(s => s.Product.Name).ThenBy(s => s.Product.Id),
        };

        var rows = await (limit is { } max ? stock.Take(max) : stock.Skip(page.Skip).Take(page.PageSize))
            .Select(s => new
            {
                s.Product.Id,
                s.Product.Sku,
                s.Product.Name,
                s.Product.Status,
                s.Product.TrackingMode,
                s.Product.MinStockLevel,
                Category = db.Categories.Where(c => c.Id == s.Product.CategoryId).Select(c => c.Name).FirstOrDefault(),
                Unit = db.Units.Where(u => u.Id == s.Product.BaseUnitId).Select(u => new { u.Code, u.DecimalPlaces }).First(),
                s.OnHand,
                s.Reserved,
                s.Value,
                s.Product.ImageFileId,
                s.Product.CategoryId,
                s.Product.Brand,
                s.Product.Model,
            })
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        var cost = await views.CanSeeCostAsync(cancellationToken).ConfigureAwait(false);
        var items = rows.Select(r => new StockRow(
            r.Id, r.Sku, r.Name, r.Category, r.Unit.Code, r.Unit.DecimalPlaces, CatalogNames.Of(r.Status), CatalogNames.Of(r.TrackingMode),
            r.OnHand, r.Reserved, r.OnHand - r.Reserved, r.MinStockLevel, StockNames.Of(StockLevels.Of(r.OnHand - r.Reserved, r.MinStockLevel)),
            cost && r.OnHand > 0 ? decimal.Round(r.Value / r.OnHand, StockMath.CostDecimals) : null,
            cost ? decimal.Round(r.Value, 2) : null,
            r.ImageFileId,
            r.CategoryId,
            r.Brand,
            r.Model)).ToList();
        return new PagedResult<StockRow>(items, page.Page, page.PageSize, total);
    }

    public async Task<Result<StockSummary>> SummaryAsync(Guid? warehouseId, CancellationToken cancellationToken)
    {
        var scope = await warehouses.ScopeAsync(warehouseId, cancellationToken).ConfigureAwait(false);
        if (scope is null)
        {
            return Error.NotFound("The warehouse");
        }

        var stock = db.Products.AsNoTracking().Where(p => p.Status == ProductStatus.Active).Select(p => new
        {
            p.MinStockLevel,
            Available = db.StockBalances.Where(b => b.ProductId == p.Id && scope.Contains(b.WarehouseId)).Sum(b => (decimal?)(b.QtyOnHand - b.QtyReserved)) ?? 0,
        });
        var counts = await stock.GroupBy(_ => 1).Select(g => new
        {
            Products = g.Count(),
            Out = g.Count(s => s.Available <= 0),
            Low = g.Count(s => s.Available > 0 && s.MinStockLevel != null && s.Available <= s.MinStockLevel),
        }).FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        decimal? value = null;
        if (await views.CanSeeCostAsync(cancellationToken).ConfigureAwait(false))
        {
            value = decimal.Round(await db.StockBalances.AsNoTracking().Where(b => scope.Contains(b.WarehouseId))
                .SumAsync(b => b.QtyOnHand * b.AvgUnitCost, cancellationToken).ConfigureAwait(false), 2);
        }

        return new StockSummary(counts?.Products ?? 0, counts?.Low ?? 0, counts?.Out ?? 0, value);
    }

    public async Task<Result<ProductStockView>> GetProductAsync(Guid productId, Guid? warehouseId, CancellationToken cancellationToken)
    {
        var scope = await warehouses.ScopeAsync(warehouseId, cancellationToken).ConfigureAwait(false);
        if (scope is null)
        {
            return Error.NotFound("The warehouse");
        }

        var view = await ProductViewAsync(productId, scope, cancellationToken).ConfigureAwait(false);
        return view is null ? Error.NotFound("The product") : view;
    }

    public async Task<Result<PagedResult<MovementView>>> ListMovementsAsync(MovementQuery query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var filtered = await FilterMovementsAsync(query, cancellationToken).ConfigureAwait(false);
        if (filtered.IsFailure)
        {
            return filtered.Error!;
        }

        var page = new PageRequest(query.Page, query.PageSize);
        var movements = filtered.Value!;
        var total = await movements.LongCountAsync(cancellationToken).ConfigureAwait(false);
        var items = await ViewsAsync(movements.OrderByDescending(t => t.OccurredAt).ThenByDescending(t => t.Id).Skip(page.Skip).Take(page.PageSize), null, cancellationToken)
            .ConfigureAwait(false);
        return new PagedResult<MovementView>(items, page.Page, page.PageSize, total);
    }

    public async Task<Result<StockCardView>> GetCardAsync(Guid productId, MovementQuery query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var scope = await warehouses.ScopeAsync(query.WarehouseId, cancellationToken).ConfigureAwait(false);
        if (scope is null)
        {
            return Error.NotFound("The warehouse");
        }

        var product = await ProductViewAsync(productId, scope, cancellationToken).ConfigureAwait(false);
        if (product is null)
        {
            return Error.NotFound("The product");
        }

        var all = db.StockTransactions.AsNoTracking().Where(t => t.ProductId == productId && scope.Contains(t.WarehouseId));
        var inRange = all;
        var opening = 0m;
        if (query.From is { } from)
        {
            var start = await time.StartOfDayAsync(from, cancellationToken).ConfigureAwait(false);
            opening = await all.Where(t => t.OccurredAt < start).SumAsync(t => t.Quantity, cancellationToken).ConfigureAwait(false);
            inRange = inRange.Where(t => t.OccurredAt >= start);
        }

        if (query.To is { } to)
        {
            var end = await time.StartOfDayAsync(to.AddDays(1), cancellationToken).ConfigureAwait(false);
            inRange = inRange.Where(t => t.OccurredAt < end);
        }

        var quantityIn = await inRange.Where(t => t.Quantity > 0).SumAsync(t => t.Quantity, cancellationToken).ConfigureAwait(false);
        var quantityOut = -await inRange.Where(t => t.Quantity < 0).SumAsync(t => t.Quantity, cancellationToken).ConfigureAwait(false);
        var closing = opening + quantityIn - quantityOut;

        var page = new PageRequest(query.Page, query.PageSize);
        var ordered = inRange.OrderByDescending(t => t.OccurredAt).ThenByDescending(t => t.Id);
        var total = await inRange.LongCountAsync(cancellationToken).ConfigureAwait(false);
        var newer = page.Skip == 0 ? 0 : await ordered.Take(page.Skip).SumAsync(t => t.Quantity, cancellationToken).ConfigureAwait(false);
        var items = await ViewsAsync(ordered.Skip(page.Skip).Take(page.PageSize), closing - newer, cancellationToken).ConfigureAwait(false);
        return new StockCardView(product, query.From, query.To, opening, quantityIn, quantityOut, closing,
            new PagedResult<MovementView>(items, page.Page, page.PageSize, total));
    }

    public async Task<Result<IReadOnlyList<BatchView>>> ListBatchesAsync(Guid productId, Guid? warehouseId, bool inStockOnly, CancellationToken cancellationToken)
    {
        var scope = await warehouses.ScopeAsync(warehouseId, cancellationToken).ConfigureAwait(false);
        if (scope is null)
        {
            return Error.NotFound("The warehouse");
        }

        if (!await db.Products.AnyAsync(p => p.Id == productId, cancellationToken).ConfigureAwait(false))
        {
            return Error.NotFound("The product");
        }

        var today = await time.TodayAsync(cancellationToken).ConfigureAwait(false);
        var rows = await db.ProductBatches.AsNoTracking().Where(b => b.ProductId == productId)
            .Select(b => new
            {
                Batch = b,
                OnHand = db.StockBalances.Where(s => s.BatchId == b.Id && scope.Contains(s.WarehouseId)).Sum(s => (decimal?)s.QtyOnHand) ?? 0,
            })
            .Where(x => !inStockOnly || x.OnHand > 0)
            .ToListAsync(cancellationToken).ConfigureAwait(false);

        // First-expiry-first-out: the batch to sell or issue first comes first; batches without an expiry last.
        return rows.OrderBy(r => r.Batch.ExpiryDate is null).ThenBy(r => r.Batch.ExpiryDate).ThenBy(r => r.Batch.BatchNo, StringComparer.Ordinal)
            .Select(r => ToView(r.Batch, r.OnHand, today)).ToList();
    }

    public async Task<Result<BatchView>> UpdateBatchAsync(Guid batchId, UpdateBatchRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var batch = await db.ProductBatches.FirstOrDefaultAsync(b => b.Id == batchId, cancellationToken).ConfigureAwait(false);
        if (batch is null)
        {
            return Error.NotFound("The batch");
        }

        var product = await db.Products.AsNoTracking().FirstAsync(p => p.Id == batch.ProductId, cancellationToken).ConfigureAwait(false);
        var expiryOn = await features.IsEnabledAsync(FeatureCodes.Expiry, cancellationToken).ConfigureAwait(false);
        var errors = new FieldErrors();
        var expiry = expiryOn && product.TrackExpiry ? request.ExpiryDate : batch.ExpiryDate;
        errors.AddIf(expiryOn && product.TrackExpiry && expiry is null, "expiryDate", "Enter the expiry date of this batch.");
        if (ProductBatch.ValidateDates(request.MfgDate, expiry) is { } dateError)
        {
            errors.Add("expiryDate", dateError);
        }

        errors.AddIf(request.Mrp is < 0 or > ProductRules.MaxAmount, "mrp", "Enter an MRP of zero or more.");
        if (!errors.IsEmpty)
        {
            return errors.ToError();
        }

        var before = new { batch.MfgDate, batch.ExpiryDate, batch.Mrp };
        batch.SetDates(request.MfgDate, expiry);
        batch.SetMrp(request.Mrp);
        audit.Record(AuditActions.BatchUpdated, "product_batch", batch.Id, before, new { batch.MfgDate, batch.ExpiryDate, batch.Mrp });
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);

        var scope = await warehouses.ScopeAsync(null, cancellationToken).ConfigureAwait(false) ?? [];
        var onHand = await db.StockBalances.Where(s => s.BatchId == batch.Id && scope.Contains(s.WarehouseId))
            .SumAsync(s => s.QtyOnHand, cancellationToken).ConfigureAwait(false);
        return ToView(batch, onHand, await time.TodayAsync(cancellationToken).ConfigureAwait(false));
    }

    public async Task<Result<IReadOnlyList<ExpiringBatchView>>> ListExpiringAsync(int? withinDays, Guid? warehouseId, CancellationToken cancellationToken)
    {
        var days = withinDays ?? DefaultExpiryDays;
        if (days is < 0 or > 3650)
        {
            return FieldErrors.For("days", "Choose between 0 and 3650 days.");
        }

        var scope = await warehouses.ScopeAsync(warehouseId, cancellationToken).ConfigureAwait(false);
        if (scope is null)
        {
            return Error.NotFound("The warehouse");
        }

        var today = await time.TodayAsync(cancellationToken).ConfigureAwait(false);
        var until = today.AddDays(days);
        var cost = await views.CanSeeCostAsync(cancellationToken).ConfigureAwait(false);
        var rows = await db.StockBalances.AsNoTracking()
            .Where(s => s.QtyOnHand > 0 && s.BatchId != null && scope.Contains(s.WarehouseId))
            .Join(db.ProductBatches, s => s.BatchId, b => b.Id, (s, b) => new { s, b })
            .Where(x => x.b.ExpiryDate != null && x.b.ExpiryDate <= until)
            .Join(db.Products, x => x.s.ProductId, p => p.Id, (x, p) => new
            {
                x.s,
                x.b,
                p.Sku,
                p.Name,
                Unit = db.Units.Where(u => u.Id == p.BaseUnitId).Select(u => u.Code).First(),
            })
            .OrderBy(x => x.b.ExpiryDate).ThenBy(x => x.Name)
            .Take(1000)
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        var names = (await warehouses.ListAsync(cancellationToken).ConfigureAwait(false)).ToDictionary(w => w.Id, w => w.Name);
        return rows.Select(r => new ExpiringBatchView(
            r.b.Id, r.b.BatchNo, r.b.ExpiryDate!.Value, r.b.ExpiryDate.Value.DayNumber - today.DayNumber, r.s.ProductId, r.Sku, r.Name, r.Unit,
            r.s.WarehouseId, names.GetValueOrDefault(r.s.WarehouseId, string.Empty), r.s.QtyOnHand,
            cost ? StockMath.LineValue(r.s.QtyOnHand, r.s.AvgUnitCost) : null)).ToList();
    }

    public async Task<InventorySettings> GetSettingsAsync(CancellationToken cancellationToken) =>
        new(await settings.AllowNegativeStockAsync(cancellationToken).ConfigureAwait(false));

    public async Task<Result<InventorySettings>> UpdateSettingsAsync(InventorySettings request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var previous = await settings.SetAllowNegativeStockAsync(request.AllowNegativeStock, cancellationToken).ConfigureAwait(false);
        audit.Record(AuditActions.SettingsUpdated, "tenant_setting", null,
            new { AllowNegativeStock = previous }, new { request.AllowNegativeStock });
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return request;
    }

    public Task<ReconciliationResult> ReconcileAsync(CancellationToken cancellationToken) => reconciler.RunAsync(cancellationToken);

    // ---- helpers ---------------------------------------------------------------------------------------------------

    private async Task<ProductStockView?> ProductViewAsync(Guid productId, IReadOnlyList<Guid> scope, CancellationToken ct)
    {
        var product = await db.Products.AsNoTracking().Where(p => p.Id == productId)
            .Select(p => new { p.Id, p.Sku, p.Name, p.BaseUnitId, p.TrackingMode, p.TrackExpiry, p.MinStockLevel, Unit = db.Units.Where(u => u.Id == p.BaseUnitId).Select(u => new { u.Code, u.DecimalPlaces }).First() })
            .FirstOrDefaultAsync(ct).ConfigureAwait(false);
        if (product is null)
        {
            return null;
        }

        var cost = await views.CanSeeCostAsync(ct).ConfigureAwait(false);
        var balances = await db.StockBalances.AsNoTracking()
            .Where(b => b.ProductId == productId && scope.Contains(b.WarehouseId) && (b.QtyOnHand != 0 || b.QtyReserved != 0))
            .Select(b => new { Balance = b, Batch = db.ProductBatches.Where(x => x.Id == b.BatchId).Select(x => new { x.BatchNo, x.ExpiryDate }).FirstOrDefault() })
            .ToListAsync(ct).ConfigureAwait(false);
        var names = (await warehouses.ListAsync(ct).ConfigureAwait(false)).ToDictionary(w => w.Id, w => w.Name);
        var positions = balances
            .OrderBy(b => names.GetValueOrDefault(b.Balance.WarehouseId), StringComparer.Ordinal).ThenBy(b => b.Batch?.ExpiryDate is null).ThenBy(b => b.Batch?.ExpiryDate)
            .Select(b => new StockPositionView(
                b.Balance.WarehouseId, names.GetValueOrDefault(b.Balance.WarehouseId, string.Empty), b.Balance.BatchId, b.Batch?.BatchNo, b.Batch?.ExpiryDate,
                b.Balance.QtyOnHand, b.Balance.QtyReserved, b.Balance.Available,
                cost ? b.Balance.AvgUnitCost : null, cost ? StockMath.LineValue(b.Balance.QtyOnHand, b.Balance.AvgUnitCost) : null))
            .ToList();
        var onHand = positions.Sum(p => p.OnHand);
        var available = positions.Sum(p => p.Available);
        return new ProductStockView(
            product.Id, product.Sku, product.Name, product.BaseUnitId, product.Unit.Code, product.Unit.DecimalPlaces, CatalogNames.Of(product.TrackingMode),
            product.TrackExpiry, product.MinStockLevel, onHand, available, StockNames.Of(StockLevels.Of(available, product.MinStockLevel)),
            cost ? positions.Sum(p => p.StockValue ?? 0) : null, positions);
    }

    private async Task<Result<IQueryable<StockTransaction>>> FilterMovementsAsync(MovementQuery query, CancellationToken ct)
    {
        var scope = await warehouses.ScopeAsync(query.WarehouseId, ct).ConfigureAwait(false);
        if (scope is null)
        {
            return Error.NotFound("The warehouse");
        }

        var movements = db.StockTransactions.AsNoTracking().Where(t => scope.Contains(t.WarehouseId));
        if (query.ProductId is { } productId)
        {
            movements = movements.Where(t => t.ProductId == productId);
        }

        if (query.Type is not null)
        {
            if (StockNames.ParseTxnType(query.Type) is not { } type)
            {
                return FieldErrors.For("type", "Unknown movement type.");
            }

            movements = movements.Where(t => t.TxnType == type);
        }

        if (query.From is { } from)
        {
            var start = await time.StartOfDayAsync(from, ct).ConfigureAwait(false);
            movements = movements.Where(t => t.OccurredAt >= start);
        }

        if (query.To is { } to)
        {
            var end = await time.StartOfDayAsync(to.AddDays(1), ct).ConfigureAwait(false);
            movements = movements.Where(t => t.OccurredAt < end);
        }

        return Result<IQueryable<StockTransaction>>.Success(movements);
    }

    /// <summary>Views for an ordered page (newest first). With <paramref name="runningStart"/>, each row gets the running balance.</summary>
    private async Task<IReadOnlyList<MovementView>> ViewsAsync(IQueryable<StockTransaction> page, decimal? runningStart, CancellationToken ct)
    {
        var rows = await page.Select(t => new
        {
            Txn = t,
            Product = db.Products.Where(p => p.Id == t.ProductId).Select(p => new { p.Sku, p.Name }).First(),
            BatchNo = db.ProductBatches.Where(b => b.Id == t.BatchId).Select(b => b.BatchNo).FirstOrDefault(),
            Unit = db.Units.Where(u => u.Id == t.EnteredUnitId).Select(u => u.Code).FirstOrDefault(),
            By = db.Users.Where(u => u.Id == t.CreatedBy).Select(u => u.FullName).FirstOrDefault(),
        }).ToListAsync(ct).ConfigureAwait(false);
        var cost = await views.CanSeeCostAsync(ct).ConfigureAwait(false);
        var names = (await warehouses.ListAsync(ct).ConfigureAwait(false)).ToDictionary(w => w.Id, w => w.Name);
        var running = runningStart;
        var result = new List<MovementView>(rows.Count);
        foreach (var r in rows)
        {
            var t = r.Txn;
            result.Add(new MovementView(
                t.Id, t.OccurredAt, StockNames.Of(t.TxnType), t.ProductId, r.Product.Sku, r.Product.Name, t.WarehouseId,
                names.GetValueOrDefault(t.WarehouseId, string.Empty), r.BatchNo, t.Quantity, r.Unit, t.EnteredQuantity,
                cost ? t.UnitCost : null, cost ? t.TotalCost : null, t.BalanceAfter, running, t.ReferenceType, t.ReferenceId, t.ReferenceNo, t.Reason,
                t.ReversalOfId is not null, r.By));
            running -= t.Quantity;
        }

        return result;
    }

    private static BatchView ToView(ProductBatch batch, decimal onHand, DateOnly today) => new(
        batch.Id, batch.ProductId, batch.BatchNo, batch.MfgDate, batch.ExpiryDate, batch.Mrp, onHand,
        batch.ExpiryDate is { } expiry ? expiry.DayNumber - today.DayNumber : null);
}

/// <summary>
/// The ledger = balance invariant (docs/design/04 §1.1): for every balance row, the sum of its ledger movements must
/// equal the quantity on hand. Runs for the current tenant scope; a difference is always a bug.
/// </summary>
internal sealed class StockReconciler(InventoryDbContext db, IClock clock)
{
    public async Task<ReconciliationResult> RunAsync(CancellationToken ct)
    {
        var checkedCount = await db.StockBalances.CountAsync(ct).ConfigureAwait(false);
        var mismatches = await db.StockBalances.AsNoTracking()
            .Select(b => new
            {
                Balance = b,
                Ledger = db.StockTransactions.Where(t => t.WarehouseId == b.WarehouseId && t.ProductId == b.ProductId && t.BatchId == b.BatchId)
                    .Sum(t => (decimal?)t.Quantity) ?? 0,
            })
            .Where(x => x.Balance.QtyOnHand != x.Ledger)
            .Select(x => new
            {
                x.Balance,
                x.Ledger,
                Product = db.Products.Where(p => p.Id == x.Balance.ProductId).Select(p => new { p.Sku, p.Name }).First(),
                Warehouse = db.WarehouseSet.Where(w => w.Id == x.Balance.WarehouseId).Select(w => w.Name).First(),
                BatchNo = db.ProductBatches.Where(pb => pb.Id == x.Balance.BatchId).Select(pb => pb.BatchNo).FirstOrDefault(),
            })
            .Take(500)
            .ToListAsync(ct).ConfigureAwait(false);
        return new ReconciliationResult(clock.UtcNow, checkedCount, mismatches.Select(m => new ReconciliationMismatch(
            m.Balance.Id, m.Balance.ProductId, m.Product.Sku, m.Product.Name, m.Balance.WarehouseId, m.Warehouse, m.BatchNo,
            m.Balance.QtyOnHand, m.Ledger)).ToList());
    }
}
