using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Inventory.Application.Abstractions;
using Inventory.Application.Billing;
using Inventory.Application.Features;
using Inventory.Application.Sync;
using Inventory.Domain.Catalog;
using Inventory.Domain.Features;
using Inventory.Domain.Sync;
using Inventory.Infrastructure.Billing;
using Inventory.Infrastructure.Persistence;
using Inventory.Infrastructure.Stock;
using Inventory.Shared;
using Inventory.Shared.Results;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Sync;

/// <summary>
/// Incremental download for the phone (docs/design/05 §4.1): products (with units, prices and barcodes), stock per
/// warehouse the user may sell from, and customers.
/// </summary>
/// <remarks>
/// Change tracking: a trigger stamps every insert or update of the synced tables with the id of the database
/// transaction that made it (sync_xid), and deletes of product units and barcodes leave a tombstone. A download takes
/// a horizon, the oldest transaction still running (pg_snapshot_xmin): every transaction below it has finished, so
/// rows stamped below it are final. One download run returns rows stamped from the last run's horizon up to this one,
/// page by page, and the next run starts at this horizon. A transaction that commits late is never skipped, which
/// a timestamp or a plain sequence could not promise. The phone stores rows by id, so seeing a row twice is harmless.
/// </remarks>
internal sealed class SyncPullService(
    InventoryDbContext db,
    IInvoiceService invoices,
    CustomerService customers,
    WarehouseAccess warehouses,
    OfflineSettingsStore settingsStore,
    IFeatureGate features,
    ITenantContext context,
    IClock clock) : ISyncPullService
{
    private const int DefaultLimit = 500;
    private const int MinLimit = 20;
    private const int MaxLimit = 1000;

    public async Task<Result<SyncPull>> PullAsync(SyncPullQuery query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var device = query.DeviceId is { } deviceId ? await db.Devices.FirstOrDefaultAsync(d => d.Id == deviceId, cancellationToken).ConfigureAwait(false) : null;
        if (device is null)
        {
            return FieldErrors.For("deviceId", "Register this phone for offline billing first.");
        }

        if (device.IsRevoked)
        {
            return Error.Forbidden(ErrorCodes.DeviceRevoked, "This phone was switched off for offline billing by your Owner.");
        }

        var tenantId = context.TenantId ?? throw new InvalidOperationException("Sync needs a tenant context.");
        var setup = await invoices.SetupAsync(cancellationToken).ConfigureAwait(false);
        if (setup.IsFailure)
        {
            return setup.Error!;
        }

        var warehouseIds = (await warehouses.ListAsync(cancellationToken).ConfigureAwait(false)).Select(w => w.Id).OrderBy(id => id).ToArray();
        var scope = Hash(string.Join(",", warehouseIds));
        var cursor = Cursor.Decode(query.Cursor);
        var reset = cursor is null || cursor.Scope != scope;
        if (reset)
        {
            cursor = Cursor.Start(scope);
        }

        var horizon = cursor!.Horizon ?? await db.Database.SqlQuery<long>($"""
            SELECT pg_snapshot_xmin(pg_current_snapshot())::text::bigint AS "Value"
            """).SingleAsync(cancellationToken).ConfigureAwait(false);
        var limit = Math.Clamp(query.Limit ?? DefaultLimit, MinLimit, MaxLimit);
        var take = limit + 1;

        var (px, pid) = cursor.Products;
        var productRows = await db.Database.SqlQuery<ProductChange>($"""
            SELECT x.product_id AS id, max(x.xid) AS xid FROM (
                SELECT id AS product_id, sync_xid AS xid FROM catalog.products
                    WHERE tenant_id = {tenantId} AND sync_xid >= {px} AND sync_xid < {horizon}
                UNION ALL SELECT product_id, sync_xid FROM catalog.product_units
                    WHERE tenant_id = {tenantId} AND sync_xid >= {px} AND sync_xid < {horizon}
                UNION ALL SELECT product_id, sync_xid FROM catalog.product_barcodes
                    WHERE tenant_id = {tenantId} AND sync_xid >= {px} AND sync_xid < {horizon}
                UNION ALL SELECT entity_id, sync_xid FROM sys.sync_tombstones
                    WHERE tenant_id = {tenantId} AND entity = 'product' AND sync_xid >= {px} AND sync_xid < {horizon}
            ) x
            GROUP BY x.product_id
            HAVING (max(x.xid), x.product_id) > ({px}, {pid})
            ORDER BY 2, 1
            LIMIT {take}
            """).ToListAsync(cancellationToken).ConfigureAwait(false);

        var (sx, sw, sp) = cursor.Stock;
        var stockRows = await db.Database.SqlQuery<StockChange>($"""
            SELECT warehouse_id, product_id, max(sync_xid) AS xid
            FROM inventory.stock_balances
            WHERE tenant_id = {tenantId} AND sync_xid >= {sx} AND sync_xid < {horizon} AND warehouse_id = ANY({warehouseIds})
            GROUP BY warehouse_id, product_id
            HAVING (max(sync_xid), warehouse_id, product_id) > ({sx}, {sw}, {sp})
            ORDER BY 3, 1, 2
            LIMIT {take}
            """).ToListAsync(cancellationToken).ConfigureAwait(false);

        var customersOn = await features.IsEnabledAsync(FeatureCodes.Customers, cancellationToken).ConfigureAwait(false);
        var (cx, cid) = cursor.Customers;
        var customerRows = customersOn
            ? await db.Database.SqlQuery<ProductChange>($"""
                SELECT id, sync_xid AS xid FROM sales.customers
                WHERE tenant_id = {tenantId} AND sync_xid >= {cx} AND sync_xid < {horizon} AND (sync_xid, id) > ({cx}, {cid})
                ORDER BY sync_xid, id
                LIMIT {take}
                """).ToListAsync(cancellationToken).ConfigureAwait(false)
            : [];

        var hasMore = productRows.Count > limit || stockRows.Count > limit || customerRows.Count > limit;
        productRows = productRows.Take(limit).ToList();
        stockRows = stockRows.Take(limit).ToList();
        customerRows = customerRows.Take(limit).ToList();

        var changes = new SyncChanges(
            await ProductsAsync(productRows.Select(r => r.Id).ToList(), cancellationToken).ConfigureAwait(false),
            await StockAsync(stockRows, cancellationToken).ConfigureAwait(false),
            await CustomersAsync(customerRows.Select(r => r.Id).ToList(), cancellationToken).ConfigureAwait(false));

        // Within a run each list continues after its last row; when the run is complete the next one starts at the horizon.
        var next = hasMore
            ? cursor with
            {
                Horizon = horizon,
                Products = productRows.Count > 0 ? (productRows[^1].Xid, productRows[^1].Id) : cursor.Products,
                Stock = stockRows.Count > 0 ? (stockRows[^1].Xid, stockRows[^1].WarehouseId, stockRows[^1].ProductId) : cursor.Stock,
                Customers = customerRows.Count > 0 ? (customerRows[^1].Xid, customerRows[^1].Id) : cursor.Customers,
            }
            : Cursor.After(horizon, scope);

        var now = clock.UtcNow;
        device.Seen(context.UserId!.Value, null, null, now);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        var settings = await settingsStore.GetAsync(cancellationToken).ConfigureAwait(false);
        return new SyncPull(changes, next.Encode(), hasMore, reset, setup.Value!, settings, now);
    }

    private async Task<List<SyncProduct>> ProductsAsync(List<Guid> ids, CancellationToken ct)
    {
        if (ids.Count == 0)
        {
            return [];
        }

        var products = await StockLines.LoadProductsAsync(db, ids, ct).ConfigureAwait(false);
        var barcodes = await db.ProductBarcodes.AsNoTracking().Where(b => ids.Contains(b.ProductId))
            .Select(b => new { b.ProductId, b.Code, UnitId = db.ProductUnits.Where(u => u.Id == b.ProductUnitId).Select(u => (Guid?)u.UnitId).FirstOrDefault() })
            .ToListAsync(ct).ConfigureAwait(false);
        var byProduct = barcodes.ToLookup(b => b.ProductId);
        var categoryIds = products.Values.Select(sp => sp.Product.CategoryId).OfType<Guid>().Distinct().ToList();
        var categoryNames = await db.Categories.AsNoTracking().Where(c => categoryIds.Contains(c.Id)).ToDictionaryAsync(c => c.Id, c => c.Name, ct).ConfigureAwait(false);
        return ids.Where(products.ContainsKey).Select(id =>
        {
            var sp = products[id];
            var p = sp.Product;
            return new SyncProduct(
                p.Id, p.Sku, p.Name, p.HsnCode, p.GstRate, p.PriceIncludesTax, CatalogNames.Of(p.TrackingMode), p.Status == ProductStatus.Active,
                p.CategoryId, p.ImageFileId, InvoiceService.SaleUnits(sp), byProduct[id].Select(b => new SyncBarcode(b.Code, b.UnitId)).ToList(), p.PriorityOrder, p.Brand, p.Model,
                p.Description, p.CategoryId is { } cid ? categoryNames.GetValueOrDefault(cid) : null);
        }).ToList();
    }

    private async Task<List<SyncStock>> StockAsync(List<StockChange> rows, CancellationToken ct)
    {
        if (rows.Count == 0)
        {
            return [];
        }

        var warehouseIds = rows.Select(r => r.WarehouseId).Distinct().ToList();
        var productIds = rows.Select(r => r.ProductId).Distinct().ToList();
        var sums = await db.StockBalances.AsNoTracking()
            .Where(b => warehouseIds.Contains(b.WarehouseId) && productIds.Contains(b.ProductId))
            .GroupBy(b => new { b.WarehouseId, b.ProductId })
            .Select(g => new { g.Key.WarehouseId, g.Key.ProductId, Available = g.Sum(b => b.QtyOnHand - b.QtyReserved) })
            .ToListAsync(ct).ConfigureAwait(false);
        var byKey = sums.ToDictionary(s => (s.WarehouseId, s.ProductId), s => s.Available);
        return rows.Select(r => new SyncStock(r.WarehouseId, r.ProductId, byKey.GetValueOrDefault((r.WarehouseId, r.ProductId)))).ToList();
    }

    private async Task<List<SyncCustomer>> CustomersAsync(List<Guid> ids, CancellationToken ct)
    {
        if (ids.Count == 0)
        {
            return [];
        }

        var rows = await db.Customers.AsNoTracking().Where(c => ids.Contains(c.Id)).ToListAsync(ct).ConfigureAwait(false);
        var credit = await customers.UnusedCreditAsync(ids, ct).ConfigureAwait(false);
        return rows.Select(c => new SyncCustomer(
            c.Id, c.Name, c.Phone, c.Email, c.Gstin, c.StateCode, c.CurrentBalance, c.CreditLimit, c.CreditAvailable, credit.GetValueOrDefault(c.Id), c.IsActive)).ToList();
    }

    private static string Hash(string value) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value)))[..16];

    private sealed record ProductChange(Guid Id, long Xid);

    private sealed record StockChange(Guid WarehouseId, Guid ProductId, long Xid);

    /// <summary>
    /// Where a download stands: Horizon (set while a run is in progress), the last row of each list, and the
    /// user's warehouses (a change of warehouses starts over). Sent to the phone as opaque base64url JSON.
    /// </summary>
    private sealed record Cursor(string Scope, long? Horizon, (long Xid, Guid Id) Products, (long Xid, Guid WarehouseId, Guid ProductId) Stock, (long Xid, Guid Id) Customers)
    {
        private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { IncludeFields = true };

        public static Cursor Start(string scope) => After(0, scope);

        public static Cursor After(long horizon, string scope) => new(scope, null, (horizon, Guid.Empty), (horizon, Guid.Empty, Guid.Empty), (horizon, Guid.Empty));

        public string Encode() => Base64Url(JsonSerializer.SerializeToUtf8Bytes(new Wire(1, Scope, Horizon, Products.Xid, Products.Id, Stock.Xid, Stock.WarehouseId, Stock.ProductId, Customers.Xid, Customers.Id), Json));

        public static Cursor? Decode(string? text)
        {
            if (string.IsNullOrWhiteSpace(text))
            {
                return null;
            }

            try
            {
                var padded = text.Replace('-', '+').Replace('_', '/');
                padded += new string('=', (4 - (padded.Length % 4)) % 4);
                var wire = JsonSerializer.Deserialize<Wire>(Convert.FromBase64String(padded), Json);
                return wire is { V: 1 } w && w.S is { Length: > 0 }
                    ? new Cursor(w.S, w.H, (w.Px, w.Pi), (w.Sx, w.Sw, w.Sp), (w.Cx, w.Ci))
                    : null;
            }
            catch (FormatException)
            {
                return null;
            }
            catch (JsonException)
            {
                return null;
            }
        }

        private static string Base64Url(byte[] bytes) => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

        private sealed record Wire(int V, string S, long? H, long Px, Guid Pi, long Sx, Guid Sw, Guid Sp, long Cx, Guid Ci);
    }
}
