import type { BillingSetup, CustomerPick, OfflineSettings, SaleProduct, SyncCustomer, SyncPull, SyncProduct } from '@ims/shared'
import { database, deleteMeta, getMeta, searchText, setMeta } from './db'

/**
 * The saved copy of the business data the phone bills from when offline: what the last download sent, plus the
 * stock this phone sold since (taken off at once, so the cashier sees it) and customers added on the phone.
 */

export interface CacheInfo {
  tenantId: string
  lastPullAt: string | null
}

/** Which business the saved copy belongs to. Another business signing in starts with an empty copy. */
export async function prepareCacheFor(tenantId: string): Promise<void> {
  const info = await getMeta<CacheInfo>('cache')
  if (info?.tenantId !== tenantId) {
    await clearCache()
    await setMeta('cache', { tenantId, lastPullAt: null } satisfies CacheInfo)
  }
}

/** Forgets the saved copy (sign-out, another business). The outbox and the phone's registration stay. */
export async function clearCache(): Promise<void> {
  const db = await database()
  await db.withExclusiveTransactionAsync(async (txn) => {
    await txn.execAsync('DELETE FROM products; DELETE FROM barcodes; DELETE FROM stock; DELETE FROM customers WHERE local = 0;')
  })
  await deleteMeta('cache', 'cursor', 'setup', 'settings')
}

export const cacheInfo = () => getMeta<CacheInfo>('cache')
export const cachedCursor = () => getMeta<string>('cursor')
export const cachedSetup = () => getMeta<BillingSetup>('setup')
export const cachedSettings = () => getMeta<OfflineSettings>('settings')

export async function saveSetup(setup: BillingSetup): Promise<void> {
  await setMeta('setup', setup)
}

/** Stores one page of a download in one transaction, so a page is all saved or not at all. */
export async function applyPull(page: SyncPull, tenantId: string): Promise<void> {
  const db = await database()
  await db.withExclusiveTransactionAsync(async (txn) => {
    if (page.reset) await txn.execAsync('DELETE FROM products; DELETE FROM barcodes; DELETE FROM stock; DELETE FROM customers WHERE local = 0;')
    for (const p of page.changes.products) {
      await txn.runAsync(
        'INSERT INTO products (id, name, search, active, data) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET name = excluded.name, search = excluded.search, active = excluded.active, data = excluded.data',
        p.id,
        p.name,
        // The fields the server searches, so offline search finds the same products (a whole barcode is looked up separately).
        searchText(p.name, p.sku, p.brand, p.model, p.description, p.categoryName, p.priorityOrder == null ? null : String(p.priorityOrder)),
        p.isActive ? 1 : 0,
        JSON.stringify(p),
      )
      await txn.runAsync('DELETE FROM barcodes WHERE product_id = ?', p.id)
      for (const b of p.barcodes) await txn.runAsync('INSERT OR REPLACE INTO barcodes (code, product_id, unit_id) VALUES (?, ?, ?)', b.code, p.id, b.unitId)
    }
    for (const s of page.changes.stock) {
      await txn.runAsync(
        'INSERT INTO stock (warehouse_id, product_id, available) VALUES (?, ?, ?) ON CONFLICT (warehouse_id, product_id) DO UPDATE SET available = excluded.available',
        s.warehouseId,
        s.productId,
        s.available,
      )
    }
    for (const c of page.changes.customers) {
      await txn.runAsync(
        'INSERT INTO customers (id, name, search, active, local, data) VALUES (?, ?, ?, ?, 0, ?) ON CONFLICT (id) DO UPDATE SET name = excluded.name, search = excluded.search, active = excluded.active, local = 0, data = excluded.data',
        c.id,
        c.name,
        searchText(c.name, c.phone, c.gstin),
        c.isActive ? 1 : 0,
        JSON.stringify(c),
      )
    }
    await setMeta('cursor', page.cursor, txn)
    await setMeta('setup', page.setup, txn)
    await setMeta('settings', page.settings, txn)
    if (!page.hasMore) await setMeta('cache', { tenantId, lastPullAt: page.serverTime } satisfies CacheInfo, txn)
  })
}

function toSaleProduct(p: SyncProduct, available: number, matchedBarcode: string | null = null, matchedUnitId: string | null = null): SaleProduct {
  return {
    id: p.id,
    sku: p.sku,
    name: p.name,
    hsnCode: p.hsnCode,
    gstRate: p.gstRate,
    priceIncludesTax: p.priceIncludesTax,
    trackingMode: p.trackingMode as SaleProduct['trackingMode'],
    available,
    units: p.units,
    batches: [],
    matchedBarcode,
    matchedUnitId,
    categoryId: p.categoryId,
    imageId: p.imageId,
    brand: p.brand ?? null,
    model: p.model ?? null,
  }
}

/** Products to sell from the saved copy: an exact barcode first, else names and SKUs containing the words. */
export async function searchLocalProducts(warehouseId: string, q: string, limit = 20): Promise<SaleProduct[]> {
  const db = await database()
  type Row = { data: string; available: number | null; code: string | null; unit_id: string | null }
  const byBarcode = await db.getAllAsync<Row>(
    `SELECT p.data, s.available, b.code, b.unit_id FROM barcodes b JOIN products p ON p.id = b.product_id
     LEFT JOIN stock s ON s.product_id = p.id AND s.warehouse_id = ? WHERE b.code = ? AND p.active = 1`,
    warehouseId,
    q.trim(),
  )
  if (byBarcode.length > 0) return byBarcode.map((r) => toSaleProduct(JSON.parse(r.data) as SyncProduct, r.available ?? 0, r.code, r.unit_id))

  const words = searchText(q).split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  const rows = await db.getAllAsync<Row>(
    `SELECT p.data, s.available, NULL AS code, NULL AS unit_id FROM products p
     LEFT JOIN stock s ON s.product_id = p.id AND s.warehouse_id = ?
     WHERE p.active = 1 AND ${words.map(() => 'p.search LIKE ?').join(' AND ')} ORDER BY coalesce(json_extract(p.data, '$.priorityOrder'), 0), p.name LIMIT ?`,
    warehouseId,
    ...words.map((w) => `%${w}%`),
    limit,
  )
  return rows.map((r) => toSaleProduct(JSON.parse(r.data) as SyncProduct, r.available ?? 0))
}

/** Products to show as tiles from the saved copy: all, or one category, in priority order then by name (the same 120 as the server). */
export async function browseLocalProducts(warehouseId: string, categoryId: string | null, limit = 120): Promise<SaleProduct[]> {
  const db = await database()
  type Row = { data: string; available: number | null }
  const rows = await db.getAllAsync<Row>(
    `SELECT p.data, s.available FROM products p
     LEFT JOIN stock s ON s.product_id = p.id AND s.warehouse_id = ?
     WHERE p.active = 1 ${categoryId ? "AND json_extract(p.data, '$.categoryId') = ?" : ''} ORDER BY coalesce(json_extract(p.data, '$.priorityOrder'), 0), p.name LIMIT ?`,
    warehouseId,
    ...(categoryId ? [categoryId] : []),
    limit,
  )
  return rows.map((r) => toSaleProduct(JSON.parse(r.data) as SyncProduct, r.available ?? 0))
}

export async function localProductCount(): Promise<number> {
  const db = await database()
  return (await db.getFirstAsync<{ n: number }>('SELECT count(*) AS n FROM products WHERE active = 1'))?.n ?? 0
}

/** Takes what this phone sold off the saved stock straight away (the next download brings the server's figure). */
export async function takeStock(warehouseId: string, lines: { productId: string; baseQuantity: number }[]): Promise<void> {
  const db = await database()
  for (const line of lines) {
    await db.runAsync(
      `INSERT INTO stock (warehouse_id, product_id, available) VALUES (?, ?, ?)
       ON CONFLICT (warehouse_id, product_id) DO UPDATE SET available = available - ?`,
      warehouseId,
      line.productId,
      -line.baseQuantity,
      line.baseQuantity,
    )
  }
}

export interface LocalCustomer extends SyncCustomer {
  /** Added on this phone and not yet on the server. */
  local: boolean
}

export function toPick(c: SyncCustomer): CustomerPick {
  return { id: c.id, name: c.name, phone: c.phone, gstin: c.gstin, stateCode: c.stateCode, balance: c.currentBalance, creditAvailable: c.creditAvailable, unusedCredit: c.unusedCredit }
}

export async function searchLocalCustomers(q: string, limit = 25): Promise<LocalCustomer[]> {
  const db = await database()
  const words = searchText(q).split(/\s+/).filter(Boolean)
  const rows = await db.getAllAsync<{ data: string; local: number }>(
    `SELECT data, local FROM customers WHERE active = 1 ${words.map(() => 'AND search LIKE ?').join(' ')} ORDER BY name LIMIT ?`,
    ...words.map((w) => `%${w}%`),
    limit,
  )
  return rows.map((r) => ({ ...(JSON.parse(r.data) as SyncCustomer), local: r.local === 1 }))
}

export async function localCustomer(id: string): Promise<LocalCustomer | null> {
  const db = await database()
  const row = await db.getFirstAsync<{ data: string; local: number }>('SELECT data, local FROM customers WHERE id = ?', id)
  return row ? { ...(JSON.parse(row.data) as SyncCustomer), local: row.local === 1 } : null
}

/** A customer added on the phone: billable at once; the server's copy replaces it after the upload. */
export async function addLocalCustomer(c: SyncCustomer): Promise<void> {
  const db = await database()
  await db.runAsync(
    'INSERT OR REPLACE INTO customers (id, name, search, active, local, data) VALUES (?, ?, ?, 1, 1, ?)',
    c.id,
    c.name,
    searchText(c.name, c.phone),
    JSON.stringify(c),
  )
}

/** After an offline bill or payment: the saved balance moves like the server's will. */
export async function moveLocalBalance(customerId: string, change: number): Promise<void> {
  const c = await localCustomer(customerId)
  if (!c) return
  const db = await database()
  const next: SyncCustomer = {
    ...c,
    currentBalance: Math.round((c.currentBalance + change) * 100) / 100,
    creditAvailable: c.creditAvailable === null ? null : Math.round((c.creditAvailable - change) * 100) / 100,
  }
  await db.runAsync('UPDATE customers SET data = ? WHERE id = ?', JSON.stringify(next), customerId)
}
