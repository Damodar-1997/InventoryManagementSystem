import type { AdjustmentLineView, AdjustmentType, AdjustmentView, CreateAdjustmentRequest, ProductStockView, StockLevel, StockRow, WarehouseView } from '@ims/shared'
import type * as SQLite from 'expo-sqlite'
import { uuidv7 } from '../../../ids'
import { inventorySettings } from '../admin'
import { PRODUCT_SELECT, productSearch, productRow, type ProductRow } from './catalog'
import { audit, conflict, decimalsOk, has, invalid, localDate, need, nextNumber, notFound, paged, paging, Problem, round, text, toRupees, type Ctx } from './support'

/**
 * Stock of the shop's one warehouse: every change is a movement in the ledger with the balance after it, posted in the
 * same transaction as its document (the server's StockPostingService). The average cost is weighted, per product.
 */

export function levelOf(available: number, minStock: number | null): StockLevel {
  if (available <= 0) return 'out'
  if (minStock !== null && available <= minStock) return 'low'
  return 'ok'
}

const LEVEL_SQL = `CASE WHEN IFNULL(s.quantity, 0) <= 0 THEN 'out' WHEN p.min_stock_level IS NOT NULL AND IFNULL(s.quantity, 0) <= p.min_stock_level THEN 'low' ELSE 'ok' END`

export async function listWarehouses(ctx: Ctx): Promise<WarehouseView[]> {
  need(ctx, { anyOf: ['inventory.view', 'sales.invoice.create', 'products.view'] })
  return [{ id: ctx.warehouse.id, code: ctx.warehouse.code, name: ctx.warehouse.name, branchId: ctx.branch.id, branchName: ctx.branch.name, isDefault: true }]
}

function checkWarehouse(ctx: Ctx, warehouseId: string | null, field = 'warehouseId') {
  if (warehouseId && warehouseId !== ctx.warehouse.id) throw invalid(field, 'Choose the warehouse.')
}

type StockJoined = ProductRow & { quantity: number | null; avg_cost_paise: number | null; level: StockLevel }

function stockRowOf(ctx: Ctx, p: StockJoined): StockRow {
  const available = round(p.quantity ?? 0, 3)
  const cost = has(ctx, 'products.cost.view')
  const avg = p.avg_cost_paise ?? 0
  return {
    productId: p.id,
    sku: p.sku,
    name: p.name,
    categoryName: p.category_name,
    unitCode: p.unit_code,
    unitDecimals: p.unit_decimals,
    productStatus: p.status,
    trackingMode: 'none',
    onHand: available,
    reserved: 0,
    available,
    minStockLevel: p.min_stock_level,
    level: p.level,
    averageCost: cost ? round(avg / 100, 4) : null,
    stockValue: cost ? round((available * avg) / 100, 2) : null,
    imageId: p.image_id,
    categoryId: p.category_id,
    brand: p.brand,
    model: p.model,
  }
}

/** GET /inventory/stock: products with their quantity and level, a search, a level filter and paging. */
export async function listStock(ctx: Ctx, params: URLSearchParams) {
  need(ctx, { feature: 'INVENTORY', permission: 'inventory.view' })
  checkWarehouse(ctx, params.get('warehouseId'))
  const { page, pageSize, offset } = paging(params)
  const where = [params.get('activeOnly') === 'true' ? "p.status = 'active'" : "p.status <> 'archived'"]
  const args: (string | number | null)[] = []
  const categoryId = params.get('categoryId')
  if (categoryId) {
    where.push('(p.category_id = ? OR c.parent_id = ?)')
    args.push(categoryId, categoryId)
  }
  const search = productSearch(params.get('q'))
  if (search.sql) {
    where.push(search.sql)
    args.push(...search.args)
  }
  const level = params.get('level')
  if (level === 'attention') where.push(`${LEVEL_SQL} IN ('low', 'out')`)
  else if (level === 'low' || level === 'out' || level === 'ok') {
    where.push(`${LEVEL_SQL} = ?`)
    args.push(level)
  }
  const from = PRODUCT_SELECT.replace('FROM products p', 'FROM products p LEFT JOIN stock s ON s.product_id = p.id AND s.warehouse_id = ?')
  const allArgs = [ctx.warehouse.id, ...args]
  const filter = `WHERE ${where.join(' AND ')}`
  const order = params.get('sort') === 'priority' ? 'IFNULL(p.priority_order, 0), p.name COLLATE NOCASE' : 'p.name COLLATE NOCASE, p.id'
  const total = await ctx.db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM (${from} ${filter})`, ...allArgs)
  const select = from.replace('SELECT p.*,', `SELECT p.*, s.quantity, s.avg_cost_paise, ${LEVEL_SQL} AS level,`)
  const rows = await ctx.db.getAllAsync<StockJoined>(`${select} ${filter} ORDER BY ${order} LIMIT ? OFFSET ?`, ...allArgs, pageSize, offset)
  return paged(rows.map((r) => stockRowOf(ctx, r)), page, pageSize, total?.n ?? 0)
}

export async function productStock(ctx: Ctx, productId: string): Promise<ProductStockView> {
  need(ctx, { feature: 'INVENTORY', permission: 'inventory.view' })
  const p = await productRow(ctx.db, productId)
  if (!p) throw notFound('This product')
  const s = await ctx.db.getFirstAsync<{ quantity: number; avg_cost_paise: number }>('SELECT quantity, avg_cost_paise FROM stock WHERE product_id = ? AND warehouse_id = ?', productId, ctx.warehouse.id)
  const available = round(s?.quantity ?? 0, 3)
  const cost = has(ctx, 'products.cost.view')
  const value = cost ? round((available * (s?.avg_cost_paise ?? 0)) / 100, 2) : null
  return {
    productId: p.id,
    sku: p.sku,
    name: p.name,
    baseUnitId: p.base_unit_id,
    unitCode: p.unit_code,
    unitDecimals: p.unit_decimals,
    trackingMode: 'none',
    trackExpiry: false,
    minStockLevel: p.min_stock_level,
    onHand: available,
    available,
    level: levelOf(available, p.min_stock_level),
    stockValue: value,
    positions: s
      ? [{ warehouseId: ctx.warehouse.id, warehouseName: ctx.warehouse.name, batchId: null, batchNo: null, expiryDate: null, onHand: available, reserved: 0, available, averageCost: cost ? round(s.avg_cost_paise / 100, 4) : null, stockValue: value }]
      : [],
  }
}

// ---- Posting ----

export interface Movement {
  productId: string
  /** Signed, in the product's base unit. */
  quantity: number
  /** Incoming cost per base unit in paise; null moves at the average cost. */
  unitCostPaise: number | null
  movementType: string
  documentType: string
  documentId: string
  documentNo: string
}

/**
 * Posts one movement and returns the cost it moved at (paise per base unit). Incoming stock sets a new weighted average;
 * outgoing stock moves at the average, which does not change.
 */
export async function postMovement(txn: SQLite.SQLiteDatabase, ctx: Ctx, m: Movement): Promise<number> {
  const row = await txn.getFirstAsync<{ quantity: number; avg_cost_paise: number }>('SELECT quantity, avg_cost_paise FROM stock WHERE product_id = ? AND warehouse_id = ?', m.productId, ctx.warehouse.id)
  const oldQty = row?.quantity ?? 0
  const oldAvg = row?.avg_cost_paise ?? 0
  let avg = oldAvg
  let cost = oldAvg
  if (m.quantity > 0 && m.unitCostPaise !== null) {
    cost = m.unitCostPaise
    avg = oldQty <= 0 ? m.unitCostPaise : round((oldQty * oldAvg + m.quantity * m.unitCostPaise) / (oldQty + m.quantity), 2)
  }
  const after = round(oldQty + m.quantity, 3)
  await txn.runAsync(
    'INSERT INTO stock (product_id, warehouse_id, quantity, avg_cost_paise) VALUES (?, ?, ?, ?) ON CONFLICT (product_id, warehouse_id) DO UPDATE SET quantity = excluded.quantity, avg_cost_paise = excluded.avg_cost_paise',
    m.productId, ctx.warehouse.id, after, avg,
  )
  await txn.runAsync(
    `INSERT INTO stock_movements (id, at, product_id, warehouse_id, movement_type, quantity, unit_cost_paise, balance_after, document_type, document_id, document_no, user_id, phone_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    uuidv7(), new Date().toISOString(), m.productId, ctx.warehouse.id, m.movementType, m.quantity, cost, after, m.documentType, m.documentId, m.documentNo, ctx.actor.user.id, ctx.phone.id,
  )
  return cost
}

/** Refuses a change that would take stock below zero, unless the shop allows negative stock (StockPostingService). */
export async function checkStock(txn: SQLite.SQLiteDatabase, ctx: Ctx, outgoing: Map<string, { quantity: number; name: string }>): Promise<void> {
  if ((await inventorySettings()).allowNegativeStock) return
  const shortages: { productId: string; warehouseId: string; batchId: null; available: number; requested: number; name: string }[] = []
  for (const [productId, need] of outgoing) {
    const row = await txn.getFirstAsync<{ quantity: number }>('SELECT quantity FROM stock WHERE product_id = ? AND warehouse_id = ?', productId, ctx.warehouse.id)
    const available = round(row?.quantity ?? 0, 3)
    if (available - need.quantity < -1e-9) shortages.push({ productId, warehouseId: ctx.warehouse.id, batchId: null, available, requested: round(need.quantity, 3), name: need.name })
  }
  if (shortages.length === 0) return
  const first = shortages[0]!
  const message = shortages.length === 1 ? `Not enough stock of ${first.name}: ${first.available} available, ${first.requested} needed.` : `Not enough stock for ${shortages.length} items.`
  throw conflict('insufficient_stock', message, { shortages })
}

// ---- Stock adjustments (Record stock) ----

const TYPES: Record<Exclude<AdjustmentType, 'physical_count'>, { sign: 1 | -1 | 0; cost: boolean; permission: string; reason: boolean }> = {
  opening: { sign: 1, cost: true, permission: 'inventory.opening_stock', reason: false },
  stock_in: { sign: 1, cost: true, permission: 'inventory.stock_in', reason: false },
  stock_out: { sign: -1, cost: false, permission: 'inventory.stock_out', reason: true },
  damage: { sign: -1, cost: false, permission: 'inventory.adjust', reason: true },
  expiry: { sign: -1, cost: false, permission: 'inventory.adjust', reason: true },
  correction: { sign: 0, cost: false, permission: 'inventory.adjust', reason: true },
}

export async function createAdjustment(ctx: Ctx, body: CreateAdjustmentRequest): Promise<{ view: AdjustmentView; created: boolean }> {
  need(ctx, { feature: 'INVENTORY', permission: 'inventory.view' })
  const kind = TYPES[body.type]
  if (!kind) throw invalid('type', 'Choose what kind of stock change this is.')
  need(ctx, { permission: kind.permission })
  if (!body.requestId) throw invalid('requestId', 'The screen must send a request id.')
  const done = await ctx.db.getFirstAsync<{ data: string }>('SELECT data FROM adjustments WHERE request_id = ?', body.requestId)
  if (done) return { view: JSON.parse(done.data) as AdjustmentView, created: false }

  checkWarehouse(ctx, body.warehouseId)
  const reason = text(body.reason, 'reason', 300, 'The reason')
  if (kind.reason && !reason) throw invalid('reason', 'Say why the stock is changing.')
  const today = localDate()
  const date = body.date || today
  if (date > today) throw invalid('date', 'The date cannot be in the future.')
  if (!body.lines?.length) throw invalid('lines', 'Add at least one product.')
  if (body.lines.length > 500) throw invalid('lines', 'Use at most 500 products at a time.')
  const seesCost = has(ctx, 'products.cost.view')

  const planned: { product: ProductRow; quantity: number; costPaise: number | null }[] = []
  for (const [i, line] of body.lines.entries()) {
    const field = `lines[${i}].quantity`
    const product = await productRow(ctx.db, line.productId)
    if (!product || product.status === 'archived') throw invalid(`lines[${i}].productId`, 'This product was not found or is archived.')
    if (line.unitId && line.unitId !== product.base_unit_id) throw invalid(`lines[${i}].unitId`, `${product.name} is counted in ${product.unit_code}.`)
    if (line.batchNo || line.batchId) throw invalid(`lines[${i}].batchNo`, 'Batches need the website.')
    const q = Number(line.quantity)
    if (!Number.isFinite(q) || (kind.sign === 0 ? q === 0 : q <= 0)) throw invalid(field, kind.sign === 0 ? 'Enter a quantity other than 0 (minus to take away).' : 'Enter a quantity more than 0.')
    if (!decimalsOk(q, product.unit_decimals)) throw invalid(field, product.unit_decimals === 0 ? `${product.unit_code} is counted in whole numbers.` : `Use at most ${product.unit_decimals} decimals.`)
    let costPaise: number | null = null
    if (line.unitCost !== null && line.unitCost !== undefined && kind.cost) {
      if (!seesCost) throw new Problem(403, 'You may not enter costs.', 'permission_denied')
      const cost = Number(line.unitCost)
      if (!Number.isFinite(cost) || cost < 0 || !decimalsOk(cost, 2)) throw invalid(`lines[${i}].unitCost`, 'The cost is 0 or more, with at most 2 decimals.')
      costPaise = Math.round(cost * 100)
    } else if (kind.cost) costPaise = product.purchase_paise
    planned.push({ product, quantity: kind.sign === 0 ? q : q * kind.sign, costPaise })
  }

  const id = uuidv7()
  const now = new Date().toISOString()
  let view: AdjustmentView | null = null
  await ctx.db.withExclusiveTransactionAsync(async (txn) => {
    const outgoing = new Map<string, { quantity: number; name: string }>()
    for (const p of planned) {
      if (p.quantity >= 0) continue
      const current = outgoing.get(p.product.id)
      outgoing.set(p.product.id, { quantity: (current?.quantity ?? 0) - p.quantity, name: p.product.name })
    }
    await checkStock(txn, ctx, outgoing)
    const number = await nextNumber(txn, 'ADJ', date, ctx.phone.series)
    const lines: AdjustmentLineView[] = []
    let total = 0
    for (const [i, p] of planned.entries()) {
      const cost = await postMovement(txn, ctx, {
        productId: p.product.id,
        quantity: p.quantity,
        unitCostPaise: p.quantity > 0 ? p.costPaise : null,
        movementType: body.type,
        documentType: 'stock_adjustment',
        documentId: id,
        documentNo: number,
      })
      const value = round((Math.abs(p.quantity) * cost) / 100, 2)
      total += value
      lines.push({
        id: uuidv7(),
        lineNo: i + 1,
        productId: p.product.id,
        sku: p.product.sku,
        productName: p.product.name,
        baseUnitCode: p.product.unit_code,
        unitDecimals: p.product.unit_decimals,
        batchId: null,
        batchNo: null,
        expiryDate: null,
        enteredUnitCode: p.product.unit_code,
        enteredQuantity: Math.abs(p.quantity),
        quantity: p.quantity,
        unitCost: seesCost ? round(cost / 100, 4) : null,
        lineValue: seesCost ? value : null,
        systemQty: null,
        countedQty: null,
        variance: null,
      })
    }
    view = {
      id,
      adjustmentNo: number,
      type: body.type,
      status: 'posted',
      adjustmentDate: date,
      warehouseId: ctx.warehouse.id,
      warehouseName: ctx.warehouse.name,
      categoryId: null,
      categoryName: null,
      reason,
      postedAt: now,
      postedByName: ctx.actor.user.fullName,
      cancelledAt: null,
      cancelledByName: null,
      cancelReason: null,
      lineCount: lines.length,
      totalValue: seesCost ? round(total, 2) : null,
      createdAt: now,
      createdByName: ctx.actor.user.fullName,
      lines,
    }
    await txn.runAsync('INSERT INTO adjustments (id, adjustment_no, request_id, created_at, data, phone_id) VALUES (?, ?, ?, ?, ?, ?)', id, number, body.requestId, now, JSON.stringify(view), ctx.phone.id)
    await audit(ctx, 'stock.adjusted', { number, type: body.type, lines: lines.length }, txn)
  })
  return { view: view!, created: true }
}

/** The last stock changes of a product (the stock ledger). */
export async function productMovements(ctx: Ctx, productId: string, limit = 50) {
  need(ctx, { feature: 'INVENTORY', permission: 'inventory.ledger.view' })
  const rows = await ctx.db.getAllAsync<{ id: string; at: string; movement_type: string; quantity: number; balance_after: number; document_no: string | null; unit_cost_paise: number | null }>(
    'SELECT id, at, movement_type, quantity, balance_after, document_no, unit_cost_paise FROM stock_movements WHERE product_id = ? ORDER BY at DESC LIMIT ?',
    productId, limit,
  )
  const cost = has(ctx, 'products.cost.view')
  return rows.map((r) => ({ id: r.id, at: r.at, type: r.movement_type, quantity: r.quantity, balanceAfter: r.balance_after, documentNo: r.document_no, unitCost: cost && r.unit_cost_paise !== null ? toRupees(r.unit_cost_paise) : null }))
}
