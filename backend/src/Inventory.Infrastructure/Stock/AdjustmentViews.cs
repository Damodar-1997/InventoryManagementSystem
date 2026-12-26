using Inventory.Application.Authorization;
using Inventory.Application.Stock;
using Inventory.Domain.Authorization;
using Inventory.Domain.Stock;
using Inventory.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Stock;

/// <summary>Builds adjustment and count views. Costs and values are left out without products.cost.view.</summary>
internal sealed class AdjustmentViews(InventoryDbContext db, WarehouseAccess warehouses, IPermissionService permissions)
{
    private bool? _canSeeCost;

    public async Task<bool> CanSeeCostAsync(CancellationToken ct) =>
        _canSeeCost ??= await permissions.HasAsync(PermissionCodes.ProductsCostView, ct).ConfigureAwait(false);

    /// <summary>The document, or null when it does not exist or is in a warehouse the user cannot work in.</summary>
    public async Task<AdjustmentView?> BuildAsync(Guid id, bool includeLines, CancellationToken ct)
    {
        var doc = await db.StockAdjustments.AsNoTracking().FirstOrDefaultAsync(a => a.Id == id, ct).ConfigureAwait(false);
        if (doc is null || await warehouses.FindAsync(doc.WarehouseId, ct).ConfigureAwait(false) is not { } warehouse)
        {
            return null;
        }

        var cost = await CanSeeCostAsync(ct).ConfigureAwait(false);
        var userIds = new[] { doc.CreatedBy, doc.PostedBy, doc.CancelledBy }.Where(u => u is not null).Select(u => u!.Value).Distinct().ToList();
        var users = await db.Users.AsNoTracking().Where(u => userIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.FullName, ct).ConfigureAwait(false);
        var category = doc.CategoryId is { } categoryId
            ? await db.Categories.AsNoTracking().Where(c => c.Id == categoryId).Select(c => c.Name).FirstOrDefaultAsync(ct).ConfigureAwait(false)
            : null;
        var items = db.StockAdjustmentItems.AsNoTracking().Where(i => i.AdjustmentId == id);
        var lineCount = await items.CountAsync(ct).ConfigureAwait(false);
        var total = cost && doc.Status != AdjustmentStatus.Draft
            ? await items.SumAsync(i => decimal.Round(i.Quantity * (i.UnitCost ?? 0), 2), ct).ConfigureAwait(false)
            : (decimal?)null;
        var lines = includeLines
            ? await LinesAsync(items.OrderBy(i => i.LineNo), cost, ct).ConfigureAwait(false)
            : [];

        return new AdjustmentView(
            doc.Id, doc.AdjustmentNo, StockNames.Of(doc.Type), StockNames.Of(doc.Status), doc.AdjustmentDate, doc.WarehouseId, warehouse.Name,
            doc.CategoryId, category, doc.Reason, doc.PostedAt, Name(users, doc.PostedBy), doc.CancelledAt, Name(users, doc.CancelledBy),
            doc.CancelReason, lineCount, total, doc.CreatedAt, Name(users, doc.CreatedBy), lines);
    }

    /// <summary>Line views for an already filtered, ordered and paged query of items.</summary>
    public async Task<IReadOnlyList<AdjustmentLineView>> LinesAsync(IQueryable<StockAdjustmentItem> items, bool canSeeCost, CancellationToken ct)
    {
        var rows = await items
            .Select(i => new
            {
                Item = i,
                Product = db.Products.Where(p => p.Id == i.ProductId).Select(p => new { p.Sku, p.Name, p.BaseUnitId }).First(),
                Batch = db.ProductBatches.Where(b => b.Id == i.BatchId).Select(b => new { b.BatchNo, b.ExpiryDate }).FirstOrDefault(),
                Entered = db.Units.Where(u => u.Id == i.EnteredUnitId).Select(u => u.Code).FirstOrDefault(),
            })
            .ToListAsync(ct).ConfigureAwait(false);
        var unitIds = rows.Select(r => r.Product.BaseUnitId).Distinct().ToList();
        var units = await db.Units.AsNoTracking().Where(u => unitIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, ct).ConfigureAwait(false);

        return rows.Select(r =>
        {
            var i = r.Item;
            var unit = units[r.Product.BaseUnitId];
            return new AdjustmentLineView(
                i.Id, i.LineNo, i.ProductId, r.Product.Sku, r.Product.Name, unit.Code, unit.DecimalPlaces, i.BatchId, r.Batch?.BatchNo, r.Batch?.ExpiryDate,
                r.Entered, i.EnteredQuantity, i.Quantity, canSeeCost ? i.UnitCost : null,
                canSeeCost && i.UnitCost is { } c ? StockMath.LineValue(i.Quantity, c) : null,
                i.SystemQty, i.CountedQty, i.CountedQty is { } counted ? counted - (i.SystemQty ?? 0) : null);
        }).ToList();
    }

    private static string? Name(Dictionary<Guid, string> users, Guid? id) => id is { } value ? users.GetValueOrDefault(value) : null;
}
