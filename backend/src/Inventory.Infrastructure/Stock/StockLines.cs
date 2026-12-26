using Inventory.Domain.Catalog;
using Inventory.Domain.Stock;
using Inventory.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Stock;

/// <summary>A unit a product's stock can be entered in: its base unit (factor 1) or one of its pack units.</summary>
internal sealed record StockUnit(Guid UnitId, string Code, short DecimalPlaces, decimal Factor);

/// <summary>A product with the units its stock can be entered in.</summary>
internal sealed record StockProduct(Product Product, StockUnit BaseUnit, IReadOnlyDictionary<Guid, StockUnit> Units)
{
    public bool IsBatchTracked => Product.TrackingMode == TrackingMode.Batch;

    public StockUnit? UnitFor(Guid? unitId) => unitId is not { } id ? BaseUnit : Units.GetValueOrDefault(id);
}

/// <summary>Loads products, their units and batches for stock documents, in a few queries.</summary>
internal static class StockLines
{
    public static async Task<Dictionary<Guid, StockProduct>> LoadProductsAsync(InventoryDbContext db, IEnumerable<Guid> productIds, CancellationToken ct)
    {
        var ids = productIds.Distinct().ToList();
        var products = await db.Products.AsNoTracking().Include(p => p.Units).Where(p => ids.Contains(p.Id))
            .ToListAsync(ct).ConfigureAwait(false);
        var unitIds = products.Select(p => p.BaseUnitId).Concat(products.SelectMany(p => p.Units.Select(u => u.UnitId))).Distinct().ToList();
        var units = await db.Units.AsNoTracking().Where(u => unitIds.Contains(u.Id))
            .ToDictionaryAsync(u => u.Id, ct).ConfigureAwait(false);

        var result = new Dictionary<Guid, StockProduct>();
        foreach (var product in products)
        {
            var baseUnit = units[product.BaseUnitId];
            var map = new Dictionary<Guid, StockUnit> { [baseUnit.Id] = new(baseUnit.Id, baseUnit.Code, baseUnit.DecimalPlaces, 1m) };
            foreach (var pack in product.Units.Where(u => units.ContainsKey(u.UnitId)))
            {
                var unit = units[pack.UnitId];
                map.TryAdd(unit.Id, new StockUnit(unit.Id, unit.Code, unit.DecimalPlaces, pack.ConversionFactor));
            }

            result[product.Id] = new StockProduct(product, map[baseUnit.Id], map);
        }

        return result;
    }

    /// <summary>Batches of these products, keyed by id.</summary>
    public static Task<Dictionary<Guid, ProductBatch>> LoadBatchesAsync(InventoryDbContext db, IEnumerable<Guid> productIds, CancellationToken ct)
    {
        var ids = productIds.Distinct().ToList();
        return db.ProductBatches.Where(b => ids.Contains(b.ProductId)).ToDictionaryAsync(b => b.Id, ct);
    }
}
