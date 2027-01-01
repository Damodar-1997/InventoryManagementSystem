import type { LicenceMemory } from '@ims/shared/licence'
import { File } from 'expo-file-system'
import type * as SQLite from 'expo-sqlite'
import { getShopMeta, setShopMeta } from '../db'
import { pictureFile } from '../engine/catalog'
import { round } from '../engine/support'

/**
 * The sync package between a staff phone and the owner's main phone (design 11 §5): what changed since the other side
 * last heard, read from the change log the database triggers keep, and how it is merged. Facts (stock movements,
 * ledger lines, stock records) are only added; records keep the newest change; stock and customer balances are worked
 * out again from the facts afterwards, so no sale is ever lost.
 */

export type Entity = 'unit' | 'method' | 'category' | 'role' | 'product' | 'customer' | 'user' | 'invoice' | 'payment' | 'movement' | 'ledger' | 'adjustment'

/** In this order, so a row's parents are always there first. */
const ORDER: Entity[] = ['unit', 'method', 'category', 'role', 'product', 'customer', 'user', 'invoice', 'payment', 'movement', 'ledger', 'adjustment']
const FACTS = new Set<Entity>(['movement', 'ledger', 'adjustment'])
const TABLE: Record<Entity, string> = {
  unit: 'units',
  method: 'payment_methods',
  category: 'categories',
  role: 'roles',
  product: 'products',
  customer: 'customers',
  user: 'users',
  invoice: 'invoices',
  payment: 'payments',
  movement: 'stock_movements',
  ledger: 'customer_ledger',
  adjustment: 'adjustments',
}
/** Kept on each phone: never sent and never overwritten by a sync. */
const LOCAL_ONLY: Partial<Record<Entity, string[]>> = {
  user: ['failed_sign_ins', 'locked_until', 'last_sign_in_at'],
  // Worked out again from the ledger after every sync.
  customer: ['balance_paise'],
}
/** Shop settings the main phone sends with every sync (design 11 §5.1). */
const SHARED_META = ['business', 'businessExtras', 'salesSettings', 'inventorySettings', 'warehouse', 'branch', 'internetSync']

type Row = Record<string, SQLite.SQLiteBindValue>

export interface SyncRow {
  entity: Entity
  key: string
  /** When the row last changed (row_versions), to keep the newest. */
  at: string
  data: { row: Row; children?: Row[]; extra?: Row[]; picture?: string | null }
}

export interface SyncPackage {
  v: 1
  /** 'main' or the staff phone's id. */
  from: string
  /** The sender's last change-log number included. */
  upto: number
  /** The receiver's last change-log number the sender has merged. */
  ack: number
  rows: SyncRow[]
  /** From the main phone only: shop settings and its licence (design 11 §7). */
  meta?: Record<string, unknown>
  licence?: LicenceMemory | null
}

export interface SyncReport {
  bills: number
  payments: number
  /** Products that went below zero (two phones sold the same last piece). */
  belowZero: { name: string; quantity: number }[]
  /** Customers over their credit limit (they bought on two phones). */
  overLimit: { name: string; balance: number; limit: number }[]
  /** New products waiting for the owner. */
  waiting: number
}

// ---- Reading ----

const columnsCache = new Map<string, Set<string>>()

/** A table's own columns: names from another phone are checked against them before they reach any SQL. */
async function columnsOf(db: SQLite.SQLiteDatabase, table: string): Promise<Set<string>> {
  let columns = columnsCache.get(table)
  if (!columns) {
    const info = await db.getAllAsync<{ name: string }>(`PRAGMA table_info(${table})`)
    columns = new Set(info.map((c) => c.name))
    columnsCache.set(table, columns)
  }
  return columns
}

function without(row: Row, drop: string[] | undefined): Row {
  if (!drop) return row
  const copy = { ...row }
  for (const c of drop) delete copy[c]
  return copy
}

async function readEntity(db: SQLite.SQLiteDatabase, entity: Entity, key: string, withPictures: boolean): Promise<SyncRow['data'] | null> {
  const row = await db.getFirstAsync<Row>(`SELECT * FROM ${TABLE[entity]} WHERE id = ?`, key)
  if (!row) return null
  const data: SyncRow['data'] = { row: without(row, LOCAL_ONLY[entity]) }
  if (entity === 'product') {
    data.children = await db.getAllAsync<Row>('SELECT * FROM barcodes WHERE product_id = ?', key)
    const imageId = row.image_id as string | null
    if (withPictures && imageId) {
      const file = pictureFile(imageId)
      data.picture = file.exists ? await file.base64() : null
    }
  } else if (entity === 'user') {
    data.children = await db.getAllAsync<Row>('SELECT * FROM user_roles WHERE user_id = ?', key)
    data.extra = await db.getAllAsync<Row>('SELECT * FROM user_permissions WHERE user_id = ?', key)
    // The profile picture goes along like a product picture (only when the person changed).
    const photoId = row.photo_id as string | null | undefined
    if (withPictures && photoId) {
      const file = pictureFile(photoId)
      data.picture = file.exists ? await file.base64() : null
    }
  } else if (entity === 'invoice') {
    data.children = await db.getAllAsync<Row>('SELECT * FROM invoice_lines WHERE invoice_id = ?', key)
  } else if (entity === 'payment') {
    data.children = await db.getAllAsync<Row>('SELECT * FROM payment_allocations WHERE payment_id = ?', key)
  }
  return data
}

/** Bills, payments and stock records go only to the phone they were made on (design 11 §6). */
function belongsTo(entity: Entity, data: SyncRow['data'], phoneId: string | null): boolean {
  if (phoneId === null) return true
  if (entity === 'invoice' || entity === 'payment' || entity === 'adjustment') return data.row.phone_id === phoneId
  return true
}

export async function lastLogNumber(db: SQLite.SQLiteDatabase): Promise<number> {
  const row = await db.getFirstAsync<{ n: number | null }>('SELECT MAX(seq) AS n FROM sync_log')
  return row?.n ?? 0
}

/** A short mark of the shop settings sent to staff phones, to notice a change that is not in the change log. */
export async function sharedMetaMark(db: SQLite.SQLiteDatabase): Promise<string> {
  let text = ''
  for (const k of SHARED_META) text += `${k}=${JSON.stringify(await getShopMeta<unknown>(k, db))};`
  let hash = 5381
  for (let i = 0; i < text.length; i++) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0
  return `${text.length}-${hash.toString(36)}`
}

export interface BuildInput {
  /** 'main', or this staff phone's id. */
  from: string
  /** Who it is for: 'main', or a staff phone's id (its own changes are not sent back). */
  to: string
  /** The last of our log numbers the other side has merged. */
  since: number
  /** The last of their log numbers we have merged. */
  ack: number
  /** Everything, not only the log: the first copy for a new phone. */
  full?: boolean
}

export async function buildPackage(db: SQLite.SQLiteDatabase, input: BuildInput): Promise<SyncPackage> {
  const upto = await lastLogNumber(db)
  const forPhone = input.from === 'main' ? input.to : null
  let keys: { entity: Entity; key: string }[]
  if (input.full) {
    keys = []
    for (const entity of ORDER) {
      const ids = await db.getAllAsync<{ id: string }>(`SELECT id FROM ${TABLE[entity]}`)
      keys.push(...ids.map((r) => ({ entity, key: r.id })))
    }
  } else {
    keys = await db.getAllAsync<{ entity: Entity; key: string }>(
      'SELECT entity, key FROM sync_log WHERE seq > ? AND seq <= ? AND (origin IS NULL OR origin <> ?) GROUP BY entity, key',
      input.since, upto, input.to,
    )
  }
  const now = new Date().toISOString()
  const rows: SyncRow[] = []
  for (const { entity, key } of keys) {
    if (!ORDER.includes(entity)) continue
    const data = await readEntity(db, entity, key, true)
    if (!data || !belongsTo(entity, data, forPhone)) continue
    const version = await db.getFirstAsync<{ at: string }>('SELECT at FROM row_versions WHERE entity = ? AND key = ?', entity, key)
    rows.push({ entity, key, at: version?.at ?? now, data })
  }
  const pkg: SyncPackage = { v: 1, from: input.from, upto, ack: input.ack, rows }
  if (input.from === 'main') {
    pkg.meta = {}
    for (const k of SHARED_META) {
      const value = await getShopMeta<unknown>(k, db)
      if (value !== null) pkg.meta[k] = value
    }
    pkg.licence = await getShopMeta<LicenceMemory>('licence', db)
  }
  return pkg
}

// ---- Merging ----

async function upsert(txn: SQLite.SQLiteDatabase, table: string, conflict: string, row: Row, keep: string[] = []): Promise<void> {
  const allowed = await columnsOf(txn, table)
  const cols = Object.keys(row).filter((c) => allowed.has(c))
  if (!cols.includes(conflict)) throw new Error(`A ${table} row without ${conflict}.`)
  const updates = cols.filter((c) => c !== conflict && !keep.includes(c)).map((c) => `${c} = excluded.${c}`)
  await txn.runAsync(
    `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})
     ON CONFLICT (${conflict}) DO ${updates.length ? `UPDATE SET ${updates.join(', ')}` : 'NOTHING'}`,
    ...cols.map((c) => row[c] ?? null),
  )
}

async function insertMissing(txn: SQLite.SQLiteDatabase, table: string, row: Row, mode: 'IGNORE' | 'REPLACE' = 'IGNORE'): Promise<void> {
  const allowed = await columnsOf(txn, table)
  const cols = Object.keys(row).filter((c) => allowed.has(c))
  await txn.runAsync(`INSERT OR ${mode} INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, ...cols.map((c) => row[c] ?? null))
}

async function exists(txn: SQLite.SQLiteDatabase, table: string, id: unknown): Promise<boolean> {
  return !!(await txn.getFirstAsync(`SELECT 1 FROM ${table} WHERE id = ?`, id as string))
}

interface Touched {
  products: Set<string>
  customers: Set<string>
  bills: number
  payments: number
}

async function applyRow(txn: SQLite.SQLiteDatabase, r: SyncRow, touched: Touched): Promise<void> {
  const { entity, data } = r
  if (!ORDER.includes(entity) || !data?.row) return
  const table = TABLE[entity]
  if (FACTS.has(entity)) {
    if (entity === 'ledger' && !(await exists(txn, 'customers', data.row.customer_id))) return
    await insertMissing(txn, table, data.row)
    if (entity === 'movement') touched.products.add(String(data.row.product_id))
    if (entity === 'ledger') touched.customers.add(String(data.row.customer_id))
    return
  }

  // Records: the newest change wins.
  const local = await txn.getFirstAsync<{ at: string }>('SELECT at FROM row_versions WHERE entity = ? AND key = ?', entity, r.key)
  if (local && local.at > r.at && (await exists(txn, table, r.key))) return

  await upsert(txn, table, 'id', data.row, LOCAL_ONLY[entity])
  if (entity === 'product') {
    await txn.runAsync('DELETE FROM barcodes WHERE product_id = ?', r.key)
    for (const b of data.children ?? []) await insertMissing(txn, 'barcodes', b, 'REPLACE')
    const imageId = data.row.image_id as string | null
    if (imageId && data.picture) {
      const file = pictureFile(imageId)
      if (!file.exists) await file.write(data.picture, { encoding: 'base64' })
    }
  } else if (entity === 'user') {
    await txn.runAsync('DELETE FROM user_roles WHERE user_id = ?', r.key)
    for (const ur of data.children ?? []) if (await exists(txn, 'roles', ur.role_id)) await insertMissing(txn, 'user_roles', ur)
    await txn.runAsync('DELETE FROM user_permissions WHERE user_id = ?', r.key)
    for (const up of data.extra ?? []) await insertMissing(txn, 'user_permissions', up)
    const photoId = data.row.photo_id as string | null | undefined
    if (photoId && data.picture) {
      const file = pictureFile(photoId)
      if (!file.exists) await file.write(data.picture, { encoding: 'base64' })
    }
  } else if (entity === 'invoice') {
    for (const line of data.children ?? []) await insertMissing(txn, 'invoice_lines', line)
    touched.bills++
  } else if (entity === 'payment') {
    for (const a of data.children ?? []) if (await exists(txn, 'invoices', a.invoice_id)) await insertMissing(txn, 'payment_allocations', a, 'REPLACE')
    touched.payments++
  } else if (entity === 'customer') {
    touched.customers.add(r.key)
  }
  await txn.runAsync('INSERT OR REPLACE INTO row_versions (entity, key, at) VALUES (?, ?, ?)', entity, r.key, r.at)
}

/** Stock and average cost from every movement, in time order: the engine's own weighted average (stock.ts). */
async function recomputeStock(txn: SQLite.SQLiteDatabase, productId: string): Promise<void> {
  if (!(await exists(txn, 'products', productId))) return
  const moves = await txn.getAllAsync<{ warehouse_id: string; quantity: number; unit_cost_paise: number | null }>(
    'SELECT warehouse_id, quantity, unit_cost_paise FROM stock_movements WHERE product_id = ? ORDER BY at, id',
    productId,
  )
  const places = new Map<string, { qty: number; avg: number }>()
  for (const m of moves) {
    const p = places.get(m.warehouse_id) ?? { qty: 0, avg: 0 }
    if (m.quantity > 0 && m.unit_cost_paise !== null) p.avg = p.qty <= 0 ? m.unit_cost_paise : round((p.qty * p.avg + m.quantity * m.unit_cost_paise) / (p.qty + m.quantity), 2)
    p.qty = round(p.qty + m.quantity, 3)
    places.set(m.warehouse_id, p)
  }
  for (const [warehouseId, p] of places) {
    await txn.runAsync(
      'INSERT INTO stock (product_id, warehouse_id, quantity, avg_cost_paise) VALUES (?, ?, ?, ?) ON CONFLICT (product_id, warehouse_id) DO UPDATE SET quantity = excluded.quantity, avg_cost_paise = excluded.avg_cost_paise',
      productId, warehouseId, p.qty, p.avg,
    )
  }
}

/** A customer's balance from every ledger line, whichever phone wrote it. */
async function recomputeBalance(txn: SQLite.SQLiteDatabase, customerId: string): Promise<void> {
  const row = await txn.getFirstAsync<{ n: number | null }>('SELECT SUM(debit_paise - credit_paise) AS n FROM customer_ledger WHERE customer_id = ?', customerId)
  await txn.runAsync('UPDATE customers SET balance_paise = ? WHERE id = ?', row?.n ?? 0, customerId)
}

/**
 * Merges a package from `origin` ('main' or a staff phone's id). Running the same package twice changes nothing.
 * The triggers mark every change it makes as coming from `origin`, so it is not sent back there.
 */
export async function applyPackage(db: SQLite.SQLiteDatabase, pkg: SyncPackage, origin: string): Promise<SyncReport> {
  if (pkg.v !== 1 || !Array.isArray(pkg.rows)) throw new Error('This is not a sync file of this app.')
  const touched: Touched = { products: new Set(), customers: new Set(), bills: 0, payments: 0 }
  const rows = [...pkg.rows].sort((a, b) => ORDER.indexOf(a.entity) - ORDER.indexOf(b.entity))
  await db.withExclusiveTransactionAsync(async (txn) => {
    await setShopMeta('syncOrigin', origin, txn)
    try {
      for (const r of rows) await applyRow(txn, r, touched)
      for (const productId of touched.products) await recomputeStock(txn, productId)
      for (const customerId of touched.customers) await recomputeBalance(txn, customerId)
      if (pkg.meta) for (const [k, value] of Object.entries(pkg.meta)) if (SHARED_META.includes(k)) await setShopMeta(k, value, txn)
    } finally {
      await txn.runAsync("DELETE FROM meta WHERE key = 'syncOrigin'")
    }
  })
  return report(db, touched)
}

async function report(db: SQLite.SQLiteDatabase, touched: Touched): Promise<SyncReport> {
  const belowZero: SyncReport['belowZero'] = []
  for (const id of touched.products) {
    const row = await db.getFirstAsync<{ name: string; quantity: number }>('SELECT p.name, s.quantity FROM stock s JOIN products p ON p.id = s.product_id WHERE s.product_id = ? AND s.quantity < 0', id)
    if (row) belowZero.push({ name: row.name, quantity: row.quantity })
  }
  const overLimit: SyncReport['overLimit'] = []
  for (const id of touched.customers) {
    const row = await db.getFirstAsync<{ name: string; balance_paise: number; credit_limit_paise: number | null }>(
      'SELECT name, balance_paise, credit_limit_paise FROM customers WHERE id = ? AND credit_limit_paise > 0 AND balance_paise > credit_limit_paise',
      id,
    )
    if (row) overLimit.push({ name: row.name, balance: row.balance_paise / 100, limit: (row.credit_limit_paise ?? 0) / 100 })
  }
  const waiting = await db.getFirstAsync<{ n: number }>("SELECT COUNT(*) AS n FROM products WHERE approval = 'waiting'")
  return { bills: touched.bills, payments: touched.payments, belowZero, overLimit, waiting: waiting?.n ?? 0 }
}

/** The main phone's licence, taken by a staff phone when it is newer than its own (design 11 §7). */
export function newerLicence(own: LicenceMemory, main: LicenceMemory | null | undefined): LicenceMemory | null {
  if (!main?.checkedInAt) return null
  if (own.checkedInAt && own.checkedInAt >= main.checkedInAt && own.sequence >= main.sequence) return null
  const latest = [own.latestSeenAt, main.latestSeenAt].filter((x): x is string => !!x).sort().pop() ?? null
  return { ...main, latestSeenAt: latest }
}

/** A sync file's name: sync-S01-2026-12-29.imssync. */
export function syncFileName(series: string, reply: boolean): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${reply ? 'reply' : 'sync'}-${series}-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.imssync`
}

export const readTextFile = (uri: string) => new File(uri).text()
