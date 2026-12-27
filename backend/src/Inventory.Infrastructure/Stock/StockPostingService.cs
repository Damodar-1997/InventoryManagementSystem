using System.Globalization;
using Inventory.Application.Abstractions;
using Inventory.Application.Notifications;
using Inventory.Application.Stock;
using Inventory.Domain.Authorization;
using Inventory.Domain.Messaging;
using Inventory.Domain.Stock;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared;
using Inventory.Shared.Results;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Stock;

/// <inheritdoc cref="IStockPostingService"/>
/// <remarks>
/// Adds the changes to the context; the caller saves and commits them together with its document. Concurrency
/// (critical test #9): balance rows are created if missing, then locked with SELECT … FOR UPDATE in a fixed order
/// (warehouse, product, batch), so a second posting of the same stock waits, re-reads the committed balance and is
/// refused when it would go below zero. READ COMMITTED plus row locks is enough.
/// </remarks>
internal sealed class StockPostingService(
    InventoryDbContext db, InventorySettingsStore settings, INotificationPublisher publisher, ITenantContext context, IClock clock)
    : IStockPostingService
{
    public async Task<Result<IReadOnlyList<PostedMovement>>> PostAsync(StockPostingRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (db.Database.CurrentTransaction is null)
        {
            throw new InvalidOperationException("Stock posting must run inside the caller's database transaction.");
        }

        var tenantId = context.TenantId ?? throw new InvalidOperationException("Stock posting needs a tenant context.");
        var userId = context.UserId ?? throw new InvalidOperationException("Stock posting needs the acting user.");
        if (request.Movements.Count == 0)
        {
            return Array.Empty<PostedMovement>();
        }

        foreach (var movement in request.Movements)
        {
            if (movement.Quantity == 0 || !StockMath.HasAtMostDecimals(movement.Quantity, StockMath.QuantityDecimals) || movement.UnitCost < 0)
            {
                throw new ArgumentException("Stock movements must be non-zero, have at most 3 decimals and a non-negative cost.", nameof(request));
            }
        }

        var now = clock.UtcNow;
        var balances = await LockBalancesAsync(tenantId, request.Movements, now, cancellationToken).ConfigureAwait(false);

        var shortages = await FindShortagesAsync(request.Movements, balances, request.AllowNegative, cancellationToken).ConfigureAwait(false);
        if (shortages.Count > 0)
        {
            return InsufficientStock(shortages);
        }

        var posted = new List<PostedMovement>(request.Movements.Count);
        foreach (var movement in request.Movements)
        {
            var balance = balances[Key.Of(movement)];
            var unitCost = balance.Apply(movement.Quantity, movement.UnitCost, now);
            var transaction = StockTransaction.Create(new StockTransactionData(
                movement.WarehouseId,
                movement.ProductId,
                movement.BatchId,
                movement.Type,
                movement.Quantity,
                movement.EnteredUnitId,
                movement.EnteredQuantity,
                movement.ConversionFactor,
                unitCost,
                balance.QtyOnHand,
                request.ReferenceType,
                request.ReferenceId,
                movement.ReferenceLineId,
                request.ReferenceNo,
                Truncate(request.Reason, 200),
                movement.ReversalOfId,
                request.OccurredAt,
                now,
                userId));
            db.StockTransactions.Add(transaction);
            posted.Add(new PostedMovement(transaction.Id, movement.ReferenceLineId, movement.Quantity, unitCost, balance.QtyOnHand));
        }

        await RaiseStockAlertsAsync(request.Movements, cancellationToken).ConfigureAwait(false);

        return posted;
    }

    /// <summary>
    /// Low and out-of-stock alerts for stock that went out: raised when a product's available quantity in a warehouse
    /// crosses its minimum (or reaches zero) with this posting, so the same alert is not repeated on every later sale.
    /// </summary>
    private async Task RaiseStockAlertsAsync(IReadOnlyList<StockMovementRequest> movements, CancellationToken ct)
    {
        var outgoing = movements.GroupBy(m => (m.WarehouseId, m.ProductId))
            .Select(g => (g.Key.WarehouseId, g.Key.ProductId, Net: g.Sum(m => m.Quantity)))
            .Where(x => x.Net < 0)
            .ToList();
        if (outgoing.Count == 0)
        {
            return;
        }

        var productIds = outgoing.Select(x => x.ProductId).Distinct().ToList();
        var warehouseIds = outgoing.Select(x => x.WarehouseId).Distinct().ToList();
        // The balances changed above are not saved yet, so the database still holds the quantities from before this posting.
        var before = (await db.StockBalances.AsNoTracking()
            .Where(b => warehouseIds.Contains(b.WarehouseId) && productIds.Contains(b.ProductId))
            .GroupBy(b => new { b.WarehouseId, b.ProductId })
            .Select(g => new { g.Key.WarehouseId, g.Key.ProductId, Available = g.Sum(b => b.QtyOnHand - b.QtyReserved) })
            .ToListAsync(ct).ConfigureAwait(false))
            .ToDictionary(x => (x.WarehouseId, x.ProductId), x => x.Available);
        var products = await db.Products.AsNoTracking().Where(p => productIds.Contains(p.Id))
            .Select(p => new { p.Id, p.Name, p.MinStockLevel, Unit = db.Units.Where(u => u.Id == p.BaseUnitId).Select(u => u.Code).First() })
            .ToDictionaryAsync(p => p.Id, ct).ConfigureAwait(false);
        var warehouses = await db.WarehouseSet.AsNoTracking().Where(w => warehouseIds.Contains(w.Id))
            .Select(w => new { w.Id, w.Name, w.BranchId })
            .ToDictionaryAsync(w => w.Id, ct).ConfigureAwait(false);

        foreach (var (warehouseId, productId, net) in outgoing)
        {
            var was = before.GetValueOrDefault((warehouseId, productId));
            var now = was + net;
            var product = products[productId];
            var warehouse = warehouses[warehouseId];
            var type = was > 0 && now <= 0 ? NotificationTypes.OutOfStock
                : product.MinStockLevel is { } min && was > min && now <= min ? NotificationTypes.LowStock
                : null;
            if (type is null)
            {
                continue;
            }

            var left = $"{now.ToString("0.###", CultureInfo.InvariantCulture)} {product.Unit} left in {warehouse.Name}";
            await publisher.PublishAsync(new NotificationMessage(
                type,
                type == NotificationTypes.OutOfStock ? NotificationSeverities.Critical : NotificationSeverities.Warning,
                type == NotificationTypes.OutOfStock ? $"Out of stock: {product.Name}" : $"Low stock: {product.Name}",
                product.MinStockLevel is { } minimum ? $"{left} · minimum {minimum.ToString("0.###", CultureInfo.InvariantCulture)}" : left,
                warehouse.BranchId, "product", productId, [PermissionCodes.InventoryView, PermissionCodes.ReportsView],
                DedupeKey: $"{type}:{productId:N}:{warehouseId:N}"), ct).ConfigureAwait(false);
        }
    }

    /// <summary>Creates missing balance rows, locks every row the movements touch (fixed order) and loads them fresh.</summary>
    private async Task<Dictionary<Key, StockBalance>> LockBalancesAsync(
        Guid tenantId, IReadOnlyList<StockMovementRequest> movements, DateTimeOffset now, CancellationToken ct)
    {
        var keys = movements.Select(Key.Of).Distinct().ToList();
        var ids = keys.Select(_ => Ids.New(now)).ToArray();
        var warehouses = keys.Select(k => k.WarehouseId).ToArray();
        var products = keys.Select(k => k.ProductId).ToArray();
        var batches = keys.Select(k => k.BatchId).ToArray();

        await db.Database.ExecuteSqlAsync($"""
            INSERT INTO inventory.stock_balances (id, tenant_id, warehouse_id, product_id, batch_id)
            SELECT k.id, {tenantId}, k.w, k.p, k.b FROM unnest({ids}, {warehouses}, {products}, {batches}) AS k(id, w, p, b)
            ON CONFLICT DO NOTHING
            """, ct).ConfigureAwait(false);

        var locked = await db.Database.SqlQuery<Guid>($"""
            SELECT s.id AS "Value"
            FROM inventory.stock_balances s
            JOIN unnest({warehouses}, {products}, {batches}) AS k(w, p, b)
              ON s.warehouse_id = k.w AND s.product_id = k.p AND s.batch_id IS NOT DISTINCT FROM k.b
            WHERE s.tenant_id = {tenantId}
            ORDER BY s.warehouse_id, s.product_id, s.batch_id NULLS FIRST
            FOR UPDATE OF s
            """).ToListAsync(ct).ConfigureAwait(false);

        // Rows this context read earlier would be stale: drop them so the query below sees the locked, committed values.
        foreach (var entry in db.ChangeTracker.Entries<StockBalance>().Where(e => e.State == EntityState.Unchanged).ToList())
        {
            entry.State = EntityState.Detached;
        }

        var rows = await db.StockBalances.Where(b => locked.Contains(b.Id)).ToListAsync(ct).ConfigureAwait(false);
        return rows.ToDictionary(b => new Key(b.WarehouseId, b.ProductId, b.BatchId));
    }

    private async Task<List<Dictionary<string, object?>>> FindShortagesAsync(
        IReadOnlyList<StockMovementRequest> movements, Dictionary<Key, StockBalance> balances, bool allowAnyway, CancellationToken ct)
    {
        var shortages = new List<Dictionary<string, object?>>();
        var allowNegative = (bool?)null;
        foreach (var group in movements.GroupBy(Key.Of))
        {
            var net = group.Sum(m => m.Quantity);
            var balance = balances[group.Key];
            if (net >= 0 || balance.QtyOnHand + net - balance.QtyReserved >= 0)
            {
                continue;
            }

            allowNegative ??= allowAnyway || await settings.AllowNegativeStockAsync(ct).ConfigureAwait(false);
            if (allowNegative.Value)
            {
                return [];
            }

            shortages.Add(new Dictionary<string, object?>
            {
                ["productId"] = group.Key.ProductId,
                ["warehouseId"] = group.Key.WarehouseId,
                ["batchId"] = group.Key.BatchId,
                ["available"] = balance.Available,
                ["requested"] = -net,
            });
        }

        return shortages;
    }

    private static Error InsufficientStock(List<Dictionary<string, object?>> shortages) => new(
        ErrorCodes.InsufficientStock,
        shortages.Count == 1
            ? $"Not enough stock: {shortages[0]["available"]:0.###} available, {shortages[0]["requested"]:0.###} needed."
            : $"Not enough stock for {shortages.Count} items.",
        ErrorType.Conflict,
        new Dictionary<string, object?> { ["shortages"] = shortages });

    private static string? Truncate(string? value, int max) => value is null || value.Length <= max ? value : value[..max];

    private readonly record struct Key(Guid WarehouseId, Guid ProductId, Guid? BatchId)
    {
        public static Key Of(StockMovementRequest m) => new(m.WarehouseId, m.ProductId, m.BatchId);
    }
}
