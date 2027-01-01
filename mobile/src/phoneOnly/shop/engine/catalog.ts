import { businessStarters, GST_RATES, type BarcodeSymbology, type BusinessType, type CategoryView, type CreateUnitRequest, type ProductBarcodeView, type ProductDetail, type ProductListItem, type ProductStatus, type SaveProductRequest, type UnitView } from '@ims/shared'
import { Directory, File, Paths } from 'expo-file-system'
import type * as SQLite from 'expo-sqlite'
import { uuidv7 } from '../../../ids'
import { deleteCacheFile } from '../../../storageCleanup'
import { audit, conflict, decimalsOk, has, invalid, likeWord, need, notFound, onMainPhone, paged, paging, Problem, searchText, searchWords, text, toPaise, toRupees, type Ctx } from './support'

/** Categories, units, products and their pictures (the server's CatalogService, ProductService and ProductSearch). */

// ---- Seed data: the server's DefaultUnitsSeeding and PaymentMethodSeeding ----

const DEFAULT_UNITS: [code: string, name: string, decimals: number, uqc: string][] = [
  ['PCS', 'Pieces', 0, 'NOS'],
  ['BOX', 'Boxes', 0, 'BOX'],
  ['PKT', 'Packets', 0, 'PAC'],
  ['KG', 'Kilograms', 3, 'KGS'],
  ['G', 'Grams', 3, 'GMS'],
  ['L', 'Litres', 3, 'LTR'],
  ['ML', 'Millilitres', 3, 'MLT'],
  ['M', 'Metres', 3, 'MTR'],
  ['DOZ', 'Dozens', 0, 'DOZ'],
  ['SET', 'Sets', 0, 'SET'],
  ['PAIR', 'Pairs', 0, 'PRS'],
  ['BTL', 'Bottles', 0, 'BTL'],
]

const DEFAULT_METHODS: [code: string, name: string, type: string, requiresReference: boolean][] = [
  ['CASH', 'Cash', 'cash', false],
  ['UPI', 'UPI', 'upi', false],
  ['CARD', 'Card', 'card', false],
  ['BANK', 'Bank transfer', 'bank', true],
]

/** Units and payment methods, the first time the shop engine starts. */
export async function seedShop(db: SQLite.SQLiteDatabase): Promise<void> {
  const units = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM units')
  const methods = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM payment_methods')
  if ((units?.n ?? 0) > 0 && (methods?.n ?? 0) > 0) return
  await db.withExclusiveTransactionAsync(async (txn) => {
    if (!units?.n) for (const [code, name, decimals, uqc] of DEFAULT_UNITS) await txn.runAsync('INSERT INTO units (id, code, name, decimals, uqc) VALUES (?, ?, ?, ?, ?)', uuidv7(), code, name, decimals, uqc)
    if (!methods?.n) {
      let order = 1
      for (const [code, name, type, reference] of DEFAULT_METHODS) {
        await txn.runAsync('INSERT INTO payment_methods (id, code, name, method_type, requires_reference, sort_order) VALUES (?, ?, ?, ?, ?, ?)', uuidv7(), code, name, type, reference ? 1 : 0, order++)
      }
    }
  })
}

/**
 * What the shop's business type starts with (ADR 0032), the first time this phone sees that type: its extra units
 * (COIL, PLT, …) where missing, and its categories when the shop has none yet. Only adds; never renames or removes.
 * Owner's phone only: staff phones get the new units and categories with the next sync.
 */
export async function applyBusinessStarter(db: SQLite.SQLiteDatabase, type: BusinessType): Promise<boolean> {
  const starter = businessStarters[type]
  if (starter.units.length === 0 && starter.categories.length === 0) return false
  // The usual units first, so a shop that never opened the engine still gets PCS, KG and the rest.
  await seedShop(db)
  let added = false
  await db.withExclusiveTransactionAsync(async (txn) => {
    for (const unit of starter.units) {
      if (await txn.getFirstAsync('SELECT id FROM units WHERE code = ?', unit.code)) continue
      await txn.runAsync('INSERT INTO units (id, code, name, decimals, uqc) VALUES (?, ?, ?, ?, ?)', uuidv7(), unit.code, unit.name, unit.decimals, unit.uqc)
      added = true
    }
    const categories = await txn.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM categories')
    if (!categories?.n) {
      const now = new Date().toISOString()
      for (const name of starter.categories) {
        await txn.runAsync('INSERT INTO categories (id, parent_id, name, is_active, created_at, updated_at) VALUES (?, NULL, ?, 1, ?, ?)', uuidv7(), name, now, now)
        added = true
      }
    }
  })
  return added
}

// ---- Categories and units ----

interface CategoryRow {
  id: string
  parent_id: string | null
  name: string
  is_active: number
  products: number
}

export async function listCategories(ctx: Ctx): Promise<CategoryView[]> {
  need(ctx, { feature: 'PRODUCTS', permission: 'products.view' })
  const rows = await ctx.db.getAllAsync<CategoryRow>(
    `SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.status <> 'archived') AS products
       FROM categories c ORDER BY c.name COLLATE NOCASE`,
  )
  return rows.map((c) => ({ id: c.id, parentId: c.parent_id, name: c.name, isActive: c.is_active === 1, productCount: c.products }))
}

/** A category: a name, and a parent for a sub-category (two levels, as on the server). */
export async function saveCategory(ctx: Ctx, id: string | null, body: { name?: string; parentId?: string | null; isActive?: boolean }): Promise<CategoryView> {
  need(ctx, { feature: 'PRODUCTS', permission: 'categories.manage' })
  const name = text(body.name, 'name', 100, 'The name')
  if (!name) throw invalid('name', 'Enter the category name.')
  const parentId = body.parentId || null
  if (parentId) {
    const parent = await ctx.db.getFirstAsync<{ parent_id: string | null }>('SELECT parent_id FROM categories WHERE id = ?', parentId)
    if (!parent) throw invalid('parentId', 'The main category was not found.')
    if (parent.parent_id) throw invalid('parentId', 'A sub-category cannot have its own sub-categories.')
    if (parentId === id) throw invalid('parentId', 'A category cannot be inside itself.')
  }
  const same = await ctx.db.getFirstAsync('SELECT id FROM categories WHERE name = ? COLLATE NOCASE AND IFNULL(parent_id, \'\') = ? AND id <> ?', name, parentId ?? '', id ?? '')
  if (same) throw conflict('duplicate_category', `There is already a category called ${name}.`)
  const now = new Date().toISOString()
  const active = body.isActive === false ? 0 : 1
  if (id) {
    const result = await ctx.db.runAsync('UPDATE categories SET name = ?, parent_id = ?, is_active = ?, updated_at = ? WHERE id = ?', name, parentId, active, now, id)
    if (result.changes === 0) throw notFound('This category')
  } else {
    id = uuidv7()
    await ctx.db.runAsync('INSERT INTO categories (id, parent_id, name, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', id, parentId, name, active, now, now)
  }
  await audit(ctx, 'category.saved', { id, name })
  const all = await listCategories(ctx)
  return all.find((c) => c.id === id)!
}

interface UnitRow {
  id: string
  code: string
  name: string
  decimals: number
  uqc: string | null
  is_active: number
}

export async function listUnits(ctx: Ctx): Promise<UnitView[]> {
  need(ctx, { feature: 'PRODUCTS', permission: 'products.view' })
  const rows = await ctx.db.getAllAsync<UnitRow>('SELECT * FROM units ORDER BY code')
  return rows.map((u) => ({ id: u.id, code: u.code, name: u.name, decimalPlaces: u.decimals, uqcCode: u.uqc, isSystem: DEFAULT_UNITS.some(([code]) => code === u.code), isActive: u.is_active === 1 }))
}

/** POST /units: a new unit, like the server's (a code of 1–10 letters or digits, a name, 0 to 3 decimals). */
export async function createUnit(ctx: Ctx, body: CreateUnitRequest): Promise<UnitView> {
  need(ctx, { feature: 'PRODUCTS', permission: 'units.manage' })
  const code = (body.code ?? '').trim().toUpperCase()
  if (!/^[A-Z0-9]{1,10}$/.test(code)) throw invalid('code', 'A unit code is 1–10 letters or digits, e.g. CTN.')
  const name = text(body.name, 'name', 50, 'The name')
  if (!name) throw invalid('name', 'Enter the unit name.')
  const decimals = body.decimalPlaces ?? 0
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 3) throw invalid('decimalPlaces', 'Decimal places are 0 to 3.')
  if (await ctx.db.getFirstAsync('SELECT id FROM units WHERE code = ?', code)) throw conflict('duplicate_unit', `The unit ${code} already exists.`)
  const id = uuidv7()
  await ctx.db.runAsync('INSERT INTO units (id, code, name, decimals, uqc, is_active) VALUES (?, ?, ?, ?, ?, 1)', id, code, name, decimals, text(body.uqcCode, 'uqcCode', 3, 'The UQC code')?.toUpperCase() ?? 'OTH')
  await audit(ctx, 'unit.created', { id, code, name })
  return (await listUnits(ctx)).find((u) => u.id === id)!
}

// ---- Products ----

export interface ProductRow {
  id: string
  sku: string
  name: string
  brand: string | null
  model: string | null
  description: string | null
  category_id: string | null
  base_unit_id: string
  selling_paise: number
  mrp_paise: number | null
  purchase_paise: number
  min_selling_paise: number | null
  price_includes_tax: number
  gst_rate: number
  hsn_code: string | null
  priority_order: number | null
  min_stock_level: number | null
  status: ProductStatus
  image_id: string | null
  created_at: string
  updated_at: string
  unit_code: string
  unit_decimals: number
  category_name: string | null
}

/** Products with their unit and category, for every list. */
export const PRODUCT_SELECT = `
  SELECT p.*, u.code AS unit_code, u.decimals AS unit_decimals, c.name AS category_name
    FROM products p
    JOIN units u ON u.id = p.base_unit_id
    LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN categories pc ON pc.id = c.parent_id`

/**
 * ProductSearch: every word must be in the name, SKU, brand, model or description, or in the category's (or its main
 * category's) name, or be a barcode exactly, or the priority number.
 */
export function productSearch(q: string | null): { sql: string; args: (string | number | null)[] } {
  const parts: string[] = []
  const args: (string | number | null)[] = []
  for (const word of searchWords(q)) {
    const like = likeWord(word)
    const number = /^\d+$/.test(word) ? Number(word) : null
    parts.push(`(p.search_text LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\' OR pc.name LIKE ? ESCAPE '\\'
      OR EXISTS (SELECT 1 FROM barcodes b WHERE b.product_id = p.id AND b.code = ? COLLATE NOCASE) OR p.priority_order = ?)`)
    args.push(like, like, like, word, number)
  }
  return { sql: parts.join(' AND '), args }
}

async function barcodesOf(db: SQLite.SQLiteDatabase, productId: string): Promise<ProductBarcodeView[]> {
  const rows = await db.getAllAsync<{ code: string; is_primary: number }>('SELECT code, is_primary FROM barcodes WHERE product_id = ? ORDER BY is_primary DESC, code', productId)
  return rows.map((b) => ({ code: b.code, symbology: symbologyOf(b.code), unitId: null, isPrimary: b.is_primary === 1 }))
}

export async function productRow(db: SQLite.SQLiteDatabase, id: string): Promise<ProductRow | null> {
  return db.getFirstAsync<ProductRow>(`${PRODUCT_SELECT} WHERE p.id = ?`, id)
}

export async function productDetail(ctx: Ctx, id: string): Promise<ProductDetail> {
  need(ctx, { feature: 'PRODUCTS', permission: 'products.view' })
  const p = await productRow(ctx.db, id)
  if (!p) throw notFound('This product')
  return {
    id: p.id,
    sku: p.sku,
    name: p.name,
    description: p.description,
    categoryId: p.category_id,
    baseUnitId: p.base_unit_id,
    baseUnitCode: p.unit_code,
    purchasePrice: has(ctx, 'products.cost.view') ? toRupees(p.purchase_paise) : null,
    sellingPrice: toRupees(p.selling_paise),
    minSellingPrice: p.min_selling_paise === null ? null : toRupees(p.min_selling_paise),
    mrp: p.mrp_paise === null ? null : toRupees(p.mrp_paise),
    priceIncludesTax: p.price_includes_tax === 1,
    gstRate: p.gst_rate,
    hsnCode: p.hsn_code,
    minStockLevel: p.min_stock_level,
    maxStockLevel: null,
    trackingMode: 'none',
    trackExpiry: false,
    status: p.status,
    hasImage: !!p.image_id,
    imageId: p.image_id,
    priorityOrder: p.priority_order,
    brand: p.brand,
    model: p.model,
    units: [],
    barcodes: await barcodesOf(ctx.db, p.id),
    version: 1,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
  }
}

export async function listProducts(ctx: Ctx, params: URLSearchParams) {
  need(ctx, { feature: 'PRODUCTS', permission: 'products.view' })
  const { page, pageSize, offset } = paging(params)
  const where: string[] = []
  const args: (string | number | null)[] = []
  const status = params.get('status')
  if (status && status !== 'all') {
    where.push('p.status = ?')
    args.push(status)
  } else if (!status) where.push("p.status <> 'archived'")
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
  const filter = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const sorts: Record<string, string> = {
    name: 'p.name COLLATE NOCASE, p.id',
    sku: 'p.sku, p.id',
    price: 'p.selling_paise, p.id',
    priority: 'IFNULL(p.priority_order, 0), p.name COLLATE NOCASE',
    updated: 'p.updated_at, p.id',
  }
  const sort = params.get('sort') ?? 'name'
  const descending = sort.startsWith('-')
  const order = (sorts[sort.replace(/^-/, '')] ?? sorts.name!).split(', ').map((part) => (descending ? `${part} DESC` : part)).join(', ')
  const total = await ctx.db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM (${PRODUCT_SELECT} ${filter})`, ...args)
  const rows = await ctx.db.getAllAsync<ProductRow & { barcode: string | null }>(
    `SELECT x.*, (SELECT code FROM barcodes b WHERE b.product_id = x.id ORDER BY is_primary DESC LIMIT 1) AS barcode
       FROM (${PRODUCT_SELECT} ${filter} ORDER BY ${order} LIMIT ? OFFSET ?) x`,
    ...args, pageSize, offset,
  )
  const items: ProductListItem[] = rows.map((p) => ({
    id: p.id,
    sku: p.sku,
    name: p.name,
    categoryId: p.category_id,
    categoryName: p.category_name,
    baseUnitCode: p.unit_code,
    sellingPrice: toRupees(p.selling_paise),
    mrp: p.mrp_paise === null ? null : toRupees(p.mrp_paise),
    gstRate: p.gst_rate,
    status: p.status,
    primaryBarcode: p.barcode,
    hasImage: !!p.image_id,
    brand: p.brand,
    model: p.model,
    imageId: p.image_id,
  }))
  return paged(items, page, pageSize, total?.n ?? 0)
}

// ---- Saving a product ----

function symbologyOf(code: string): BarcodeSymbology {
  if (/^\d+$/.test(code) && [8, 12, 13].includes(code.length)) {
    const digits = [...code].map(Number)
    const check = digits.pop()!
    // EAN/UPC check digit: from the right, weights 3, 1, 3, 1…
    const sum = digits.reverse().reduce((total, d, i) => total + d * (i % 2 === 0 ? 3 : 1), 0)
    if ((10 - (sum % 10)) % 10 === check) return code.length === 8 ? 'ean8' : code.length === 12 ? 'upca' : 'ean13'
  }
  return 'code128'
}

const optionalAmount = (value: unknown, field: string, label: string): number | null => {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  if (!Number.isFinite(n) || n < 0) throw invalid(field, `${label} cannot be less than 0.`)
  if (!decimalsOk(n, 2)) throw invalid(field, `Use at most 2 decimals for ${label.toLowerCase()}.`)
  return n
}

async function nextSku(db: SQLite.SQLiteDatabase): Promise<string> {
  const count = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM products')
  for (let n = (count?.n ?? 0) + 1; ; n++) {
    const sku = `P${String(n).padStart(5, '0')}`
    if (!(await db.getFirstAsync('SELECT id FROM products WHERE sku = ?', sku))) return sku
  }
}

/** A staff phone's temporary product code: S01-0001 from a sync phone, NEW-0001 from a live phone. */
async function nextWaitingSku(db: SQLite.SQLiteDatabase, prefix: string): Promise<string> {
  const count = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM products WHERE sku LIKE ?', `${prefix}-%`)
  for (let n = (count?.n ?? 0) + 1; ; n++) {
    const sku = `${prefix}-${String(n).padStart(4, '0')}`
    if (!(await db.getFirstAsync('SELECT id FROM products WHERE sku = ?', sku))) return sku
  }
}

/** POST /products and PUT /products/{id}: the server's product rules, for what the phone can set. */
export async function saveProduct(ctx: Ctx, id: string | null, body: SaveProductRequest): Promise<ProductDetail> {
  need(ctx, { feature: 'PRODUCTS', permission: 'products.manage' })
  const existing = id ? await productRow(ctx.db, id) : null
  if (id && !existing) throw notFound('This product')

  const name = text(body.name, 'name', 200, 'The name')
  if (!name) throw invalid('name', 'Enter the product name.')
  const brand = text(body.brand, 'brand', 100, 'The brand')
  const model = text(body.model, 'model', 100, 'The model')
  const description = text(body.description, 'description', 2000, 'The description')
  let sku = text(body.sku, 'sku', 50, 'The SKU')?.toUpperCase() ?? null
  if (sku && !/^[A-Z0-9\-_./]+$/.test(sku)) throw invalid('sku', 'An SKU has only letters, numbers and - _ . /')

  const sellingPrice = optionalAmount(body.sellingPrice, 'sellingPrice', 'The selling price')
  if (sellingPrice === null) throw invalid('sellingPrice', 'Enter the selling price.')
  const mrp = optionalAmount(body.mrp, 'mrp', 'The MRP')
  const minSellingPrice = optionalAmount(body.minSellingPrice, 'minSellingPrice', 'The minimum price')
  if (mrp !== null && sellingPrice > mrp) throw invalid('sellingPrice', 'The selling price cannot be more than the MRP.')
  if (minSellingPrice !== null && minSellingPrice > sellingPrice) throw invalid('minSellingPrice', 'The minimum price cannot be more than the selling price.')
  let purchasePaise = existing?.purchase_paise ?? 0
  if (body.purchasePrice !== undefined && body.purchasePrice !== null) {
    if (!has(ctx, 'products.cost.view')) throw new Problem(403, 'You may not set the purchase price.', 'permission_denied')
    purchasePaise = toPaise(optionalAmount(body.purchasePrice, 'purchasePrice', 'The purchase price') ?? 0)
  }

  const gstRate = Number(body.gstRate)
  if (!(GST_RATES as readonly number[]).includes(gstRate)) throw invalid('gstRate', 'Choose a GST rate from the list.')
  const hsnCode = text(body.hsnCode, 'hsnCode', 8, 'The HSN code')
  if (hsnCode && !/^(\d{4}|\d{6}|\d{8})$/.test(hsnCode)) throw invalid('hsnCode', 'An HSN code has 4, 6 or 8 digits.')
  const minStock = body.minStockLevel === null || body.minStockLevel === undefined ? null : Number(body.minStockLevel)
  if (minStock !== null && (!Number.isFinite(minStock) || minStock < 0 || !decimalsOk(minStock, 3))) throw invalid('minStockLevel', 'The minimum stock is 0 or more, with at most 3 decimals.')
  const priority = body.priorityOrder === null || body.priorityOrder === undefined ? null : Number(body.priorityOrder)
  if (priority !== null && (!Number.isInteger(priority) || priority < 0 || priority > 99999)) throw invalid('priorityOrder', 'The priority is a whole number from 0 to 99999.')
  if (body.trackingMode && body.trackingMode !== 'none') throw invalid('trackingMode', 'Batches and serial numbers need the website.')
  if (body.units && body.units.length > 0) throw invalid('units', 'More units need the website.')

  const unit = await ctx.db.getFirstAsync<{ id: string }>('SELECT id FROM units WHERE id = ? AND (is_active = 1 OR id = ?)', body.baseUnitId, existing?.base_unit_id ?? '')
  if (!unit) throw invalid('baseUnitId', 'Choose the unit.')
  // Stock is kept in the product's unit: once stock is recorded, the unit stays (as on the server).
  if (existing && existing.base_unit_id !== body.baseUnitId && (await ctx.db.getFirstAsync('SELECT id FROM stock_movements WHERE product_id = ? LIMIT 1', existing.id))) {
    throw invalid('baseUnitId', 'Stock has been recorded in this product’s unit, so it can no longer change.')
  }
  const categoryId = body.categoryId || null
  if (categoryId && !(await ctx.db.getFirstAsync('SELECT id FROM categories WHERE id = ? AND is_active = 1', categoryId))) throw invalid('categoryId', 'Choose an active category.')

  // Barcodes: only with the Barcode part and its permission; a code belongs to one product.
  let barcodes: { code: string; isPrimary: boolean }[] | null = null
  if (body.barcodes) {
    const codes = body.barcodes.map((b) => ({ code: b.code.trim(), isPrimary: !!b.isPrimary })).filter((b) => b.code)
    if (codes.length > 0 && !(ctx.actor.enabledFeatures.includes('BARCODE') && has(ctx, 'barcodes.manage'))) throw new Problem(403, 'You may not change barcodes.', 'permission_denied')
    if (new Set(codes.map((b) => b.code.toLowerCase())).size !== codes.length) throw invalid('barcodes', 'A barcode is in the list twice.')
    for (const b of codes) {
      if (b.code.length > 64) throw invalid('barcodes', 'A barcode can have at most 64 characters.')
      const owner = await ctx.db.getFirstAsync<{ product_id: string }>('SELECT product_id FROM barcodes WHERE code = ? COLLATE NOCASE', b.code)
      if (owner && owner.product_id !== id) throw conflict('duplicate_barcode', `Another product already has the barcode ${b.code}.`)
    }
    if (codes.length > 0 && !codes.some((b) => b.isPrimary)) codes[0]!.isPrimary = true
    barcodes = codes
  }

  const now = new Date().toISOString()
  const productId = id ?? uuidv7()
  // A product added on a staff phone waits for the owner: switched off, with a temporary code (design 11 §6).
  const waiting = !existing && !onMainPhone(ctx)
  await ctx.db.withExclusiveTransactionAsync(async (txn) => {
    if (waiting) sku = await nextWaitingSku(txn, ctx.phone.series ?? 'NEW')
    sku ??= existing?.sku ?? (await nextSku(txn))
    const taken = await txn.getFirstAsync('SELECT id FROM products WHERE sku = ? AND id <> ?', sku, productId)
    if (taken) throw conflict('duplicate_sku', `Another product already has the SKU ${sku}.`)
    const values = [
      sku, name, brand, model, description, categoryId, body.baseUnitId, toPaise(sellingPrice), mrp === null ? null : toPaise(mrp), purchasePaise,
      minSellingPrice === null ? null : toPaise(minSellingPrice), body.priceIncludesTax === false ? 0 : 1, gstRate, hsnCode, priority, minStock,
      searchText(name, sku, brand, model, description), now,
    ]
    if (existing) {
      await txn.runAsync(
        `UPDATE products SET sku = ?, name = ?, brand = ?, model = ?, description = ?, category_id = ?, base_unit_id = ?, selling_paise = ?, mrp_paise = ?,
           purchase_paise = ?, min_selling_paise = ?, price_includes_tax = ?, gst_rate = ?, hsn_code = ?, priority_order = ?, min_stock_level = ?,
           search_text = ?, updated_at = ? WHERE id = ?`,
        ...values, productId,
      )
    } else {
      await txn.runAsync(
        `INSERT INTO products (sku, name, brand, model, description, category_id, base_unit_id, selling_paise, mrp_paise, purchase_paise,
           min_selling_paise, price_includes_tax, gst_rate, hsn_code, priority_order, min_stock_level, search_text, updated_at, created_at, id,
           status, approval, phone_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ...values, now, productId, waiting ? 'inactive' : 'active', waiting ? 'waiting' : null, ctx.phone.id,
      )
    }
    if (barcodes) {
      await txn.runAsync('DELETE FROM barcodes WHERE product_id = ?', productId)
      for (const b of barcodes) await txn.runAsync('INSERT INTO barcodes (code, product_id, is_primary) VALUES (?, ?, ?)', b.code, productId, b.isPrimary ? 1 : 0)
    }
    await audit(ctx, existing ? 'product.updated' : 'product.created', { id: productId, sku, name }, txn)
  })
  return productDetail(ctx, productId)
}

/** Active, inactive (not sold) or archived (hidden). Nothing is deleted: bills keep naming the product. */
export async function setProductStatus(ctx: Ctx, id: string, status: ProductStatus): Promise<ProductDetail> {
  need(ctx, { feature: 'PRODUCTS', permission: 'products.manage' })
  if (!['active', 'inactive', 'archived'].includes(status)) throw invalid('status', 'Choose active, inactive or archived.')
  const result = await ctx.db.runAsync('UPDATE products SET status = ?, updated_at = ? WHERE id = ?', status, new Date().toISOString(), id)
  if (result.changes === 0) throw notFound('This product')
  await audit(ctx, 'product.status_changed', { id, status })
  return productDetail(ctx, id)
}

// ---- Pictures, kept in the app's own files ----

export function pictureFolder(): Directory {
  const folder = new Directory(Paths.document, 'shop-pictures')
  if (!folder.exists) folder.create({ intermediates: true, idempotent: true })
  return folder
}

/**
 * A picture file. The name ends in .jpg for older backups, packages and phones; since design 10 §4.9 the bytes are WebP
 * (older pictures may still be JPEG). Both show the same, as the phone reads the bytes, not the name.
 */
export const pictureFile = (imageId: string) => new File(pictureFolder(), `${imageId}.jpg`)

/** The file a product picture is shown from on the shop phone. */
export function shopPictureUri(imageId: string): string {
  return pictureFile(imageId).uri
}

export async function saveProductPicture(ctx: Ctx, productId: string, sourceUri: string): Promise<ProductDetail> {
  need(ctx, { feature: 'PRODUCTS', permission: 'products.manage' })
  const product = await productRow(ctx.db, productId)
  if (!product) throw notFound('This product')
  const imageId = uuidv7()
  await new File(sourceUri).copy(pictureFile(imageId))
  await ctx.db.runAsync('UPDATE products SET image_id = ?, updated_at = ? WHERE id = ?', imageId, new Date().toISOString(), productId)
  // The small copy picked on the phone (or sent by a live phone) was only on its way here.
  deleteCacheFile(sourceUri)
  if (product.image_id) {
    try {
      const old = pictureFile(product.image_id)
      if (old.exists) old.delete()
    } catch {
      // An old picture left behind takes a little room and nothing else.
    }
  }
  await audit(ctx, 'product.picture_changed', { id: productId })
  return productDetail(ctx, productId)
}

/** DELETE /products/{id}/image: the product shows its initials again; the file is deleted. */
export async function removeProductPicture(ctx: Ctx, productId: string): Promise<ProductDetail> {
  need(ctx, { feature: 'PRODUCTS', permission: 'products.manage' })
  const product = await productRow(ctx.db, productId)
  if (!product) throw notFound('This product')
  if (product.image_id) {
    await ctx.db.runAsync('UPDATE products SET image_id = NULL, updated_at = ? WHERE id = ?', new Date().toISOString(), productId)
    try {
      const old = pictureFile(product.image_id)
      if (old.exists) old.delete()
    } catch {
      // An old picture left behind takes a little room and nothing else.
    }
    await audit(ctx, 'product.picture_removed', { id: productId })
  }
  return productDetail(ctx, productId)
}

// ---- New products from staff phones (design 11 §6) ----

export interface WaitingProduct {
  id: string
  sku: string
  name: string
  sellingPrice: number
  gstRate: number
  /** The phone it came from (its name on the Phones page), or null for an unknown phone. */
  phoneId: string | null
  createdAt: string
  hasPicture: boolean
}

/** Refuses unless the product is still waiting and was added on this staff phone. */
export async function ownWaitingProduct(ctx: Ctx, id: string): Promise<void> {
  const row = await ctx.db.getFirstAsync<{ approval: string | null; phone_id: string | null }>('SELECT approval, phone_id FROM products WHERE id = ?', id)
  if (!row) throw notFound('This product')
  if (row.approval !== 'waiting' || row.phone_id !== ctx.phone.id) throw new Problem(403, 'Change products on the owner’s phone.', 'owner_phone_only')
}

export async function waitingProducts(ctx: Ctx): Promise<WaitingProduct[]> {
  need(ctx, { feature: 'PRODUCTS', permission: 'products.manage' })
  const rows = await ctx.db.getAllAsync<{ id: string; sku: string; name: string; selling_paise: number; gst_rate: number; phone_id: string | null; created_at: string; image_id: string | null }>(
    "SELECT id, sku, name, selling_paise, gst_rate, phone_id, created_at, image_id FROM products WHERE approval = 'waiting' ORDER BY created_at",
  )
  return rows.map((r) => ({ id: r.id, sku: r.sku, name: r.name, sellingPrice: toRupees(r.selling_paise), gstRate: r.gst_rate, phoneId: r.phone_id, createdAt: r.created_at, hasPicture: !!r.image_id }))
}

/** Approve: the product gets a normal code (P00042), is switched on and reaches every phone. */
export async function approveProduct(ctx: Ctx, id: string): Promise<ProductDetail> {
  need(ctx, { feature: 'PRODUCTS', permission: 'products.manage' })
  await ctx.db.withExclusiveTransactionAsync(async (txn) => {
    const row = await txn.getFirstAsync<{ approval: string | null; sku: string; name: string }>('SELECT approval, sku, name FROM products WHERE id = ?', id)
    if (!row) throw notFound('This product')
    if (row.approval !== 'waiting') throw conflict('not_waiting', 'This product is not waiting for approval.')
    const sku = await nextSku(txn)
    await txn.runAsync("UPDATE products SET sku = ?, status = 'active', approval = NULL, search_text = REPLACE(search_text, ?, ?), updated_at = ? WHERE id = ?", sku, row.sku.toLowerCase(), sku.toLowerCase(), new Date().toISOString(), id)
    await audit(ctx, 'product.approved', { id, sku, name: row.name, was: row.sku }, txn)
  })
  return productDetail(ctx, id)
}

/** Reject: the product stays switched off; nothing is deleted (a staff bill may never name it, as it was never sold). */
export async function rejectProduct(ctx: Ctx, id: string): Promise<ProductDetail> {
  need(ctx, { feature: 'PRODUCTS', permission: 'products.manage' })
  const result = await ctx.db.runAsync("UPDATE products SET approval = 'rejected', status = 'inactive', updated_at = ? WHERE id = ? AND approval = 'waiting'", new Date().toISOString(), id)
  if (result.changes === 0) throw conflict('not_waiting', 'This product is not waiting for approval.')
  await audit(ctx, 'product.rejected', { id })
  return productDetail(ctx, id)
}

// ---- Pictures for live phones, sent as text ----

/** GET /shop/products/{id}/picture: the picture as base64, for a live phone's cache. */
export async function pictureAsBase64(ctx: Ctx, id: string): Promise<{ imageId: string | null; base64: string | null }> {
  need(ctx, { feature: 'PRODUCTS' })
  const row = await ctx.db.getFirstAsync<{ image_id: string | null }>('SELECT image_id FROM products WHERE id = ?', id)
  if (!row) throw notFound('This product')
  if (!row.image_id) return { imageId: null, base64: null }
  const file = pictureFile(row.image_id)
  return { imageId: row.image_id, base64: file.exists ? await file.base64() : null }
}

/** A picture sent by a live phone as { base64 }: written to a cache file, whose uri is returned. */
export async function pictureFromBase64(body: unknown): Promise<string | null> {
  const base64 = (body as { base64?: unknown } | null)?.base64
  if (typeof base64 !== 'string' || !base64) return null
  if (base64.length > 8_000_000) throw new Problem(413, 'This picture is too large.', 'too_large')
  const file = new File(Paths.cache, `incoming-${uuidv7()}.jpg`)
  await file.write(base64, { encoding: 'base64' })
  return file.uri
}

/** The picture of a request's form (React Native's FormData keeps the file's uri). */
export function pictureUriOf(body: unknown): string | null {
  const parts = (body as { getParts?: () => { uri?: string }[] } | null)?.getParts?.() ?? (body as { _parts?: [string, { uri?: string }][] } | null)?._parts?.map((p) => p[1])
  return parts?.find((p) => typeof p?.uri === 'string')?.uri ?? null
}
