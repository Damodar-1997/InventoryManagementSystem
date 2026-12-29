import {
  BillError,
  calculateBill,
  gstStates,
  type BillingSetup,
  type CancelInvoiceRequest,
  type CollectPaymentRequest,
  type CreateInvoiceRequest,
  type CustomerLedgerView,
  type CustomerListItem,
  type CustomerPick,
  type CustomerRequest,
  type CustomerType,
  type CustomerView,
  type InvoiceLineView,
  type InvoiceListItem,
  type InvoicePaymentView,
  type InvoiceView,
  type LedgerEntryView,
  type MessagingStatus,
  type PaymentCollected,
  type PaymentKind,
  type PaymentMethodView,
  type PaymentView,
  type SaleProduct,
} from '@ims/shared'
import type * as SQLite from 'expo-sqlite'
import { uuidv7 } from '../../../ids'
import { salesSettings } from '../admin'
import { getShopMeta } from '../db'
import { shopBusiness } from '../identity'
import { PRODUCT_SELECT, productRow, productSearch, type ProductRow } from './catalog'
import { checkStock, postMovement } from './stock'
import {
  audit,
  conflict,
  dateOf,
  decimalsOk,
  featureOn,
  has,
  invalid,
  likeWord,
  localDate,
  money,
  need,
  nextNumber,
  notFound,
  onMainPhone,
  ownPhoneRows,
  paged,
  paging,
  Problem,
  round,
  rule,
  text,
  toPaise,
  toRupees,
  type Ctx,
} from './support'

/**
 * Billing, customers and payments of the phone-only shop: the server's InvoiceService, PaymentService and
 * CustomerService rules, in the same order and with the same messages. A bill takes its stock, numbers itself and
 * writes the customer's account in one transaction; the same transaction id saves it only once.
 */

const MESSAGING_OFF: MessagingStatus = { whatsAppReady: false, whatsAppBillsAutomatic: false, whatsAppReceiptsAutomatic: false, whatsAppReminders: false, emailReady: false, emailBillsAutomatic: false }

/** A phone-only shop sends nothing by itself: WhatsApp opens on the phone with the message typed in. */
export function messagingStatus(): MessagingStatus {
  return MESSAGING_OFF
}

// ---- Payment methods and the billing screen ----

interface MethodRow {
  id: string
  code: string
  name: string
  method_type: PaymentMethodView['methodType']
  requires_reference: number
}

async function paymentMethods(db: SQLite.SQLiteDatabase): Promise<PaymentMethodView[]> {
  const rows = await db.getAllAsync<MethodRow>('SELECT * FROM payment_methods WHERE is_active = 1 ORDER BY sort_order, name')
  return rows.map((m) => ({ id: m.id, code: m.code, name: m.name, methodType: m.method_type, requiresReference: m.requires_reference === 1 }))
}

async function taxRules(ctx: Ctx) {
  const business = await shopBusiness()
  const chargeTax = featureOn(ctx, 'GST') && business?.gstScheme === 'regular'
  return { business, chargeTax, sellerStateCode: business?.stateCode ?? null }
}

export async function billingSetup(ctx: Ctx): Promise<BillingSetup> {
  need(ctx, { feature: 'SALES', permission: 'sales.invoice.create' })
  const { chargeTax, sellerStateCode } = await taxRules(ctx)
  const categories = await ctx.db.getAllAsync<{ id: string; name: string; n: number }>(
    `SELECT c.id, c.name, COUNT(p.id) AS n FROM categories c JOIN products p ON p.category_id = c.id AND p.status = 'active'
      WHERE c.is_active = 1 GROUP BY c.id ORDER BY c.name COLLATE NOCASE`,
  )
  return {
    warehouses: [{ id: ctx.warehouse.id, name: ctx.warehouse.name, branchId: ctx.branch.id, branchName: ctx.branch.name, stateCode: sellerStateCode, isDefault: true }],
    paymentMethods: await paymentMethods(ctx.db),
    settings: await salesSettings(),
    chargeTax,
    invoiceType: chargeTax ? 'tax_invoice' : 'bill_of_supply',
    sellerStateCode,
    canOverridePrice: has(ctx, 'sales.price.override'),
    canDiscountAboveLimit: has(ctx, 'sales.discount.above_limit'),
    canManageCustomers: featureOn(ctx, 'CUSTOMERS') && has(ctx, 'customers.manage'),
    categories: categories.map((c) => ({ id: c.id, name: c.name, productCount: c.n })),
    messaging: MESSAGING_OFF,
  }
}

type SaleRow = ProductRow & { quantity: number | null }

function saleProductOf(p: SaleRow, matched: string | null): SaleProduct {
  const price = toRupees(p.selling_paise)
  return {
    id: p.id,
    sku: p.sku,
    name: p.name,
    hsnCode: p.hsn_code,
    gstRate: p.gst_rate,
    priceIncludesTax: p.price_includes_tax === 1,
    trackingMode: 'none',
    available: round(p.quantity ?? 0, 3),
    units: [
      {
        unitId: p.base_unit_id,
        code: p.unit_code,
        decimals: p.unit_decimals,
        factor: 1,
        price,
        minPrice: p.min_selling_paise === null ? null : toRupees(p.min_selling_paise),
        mrp: p.mrp_paise === null ? null : toRupees(p.mrp_paise),
        isDefault: true,
      },
    ],
    batches: [],
    matchedBarcode: matched,
    matchedUnitId: matched ? p.base_unit_id : null,
    categoryId: p.category_id,
    imageId: p.image_id,
    brand: p.brand,
    model: p.model,
  }
}

/** GET /sales/billing/products: the tiles (browse) or a search, a scanned barcode first. */
export async function saleProducts(ctx: Ctx, params: URLSearchParams): Promise<SaleProduct[]> {
  need(ctx, { feature: 'SALES', permission: 'sales.invoice.create' })
  const q = params.get('q')?.trim() ?? ''
  const browse = params.get('browse') === 'true'
  if (!q && !browse) return []
  if (params.get('warehouseId') !== ctx.warehouse.id) throw invalid('warehouseId', 'Choose the warehouse you are selling from.')
  const from = PRODUCT_SELECT.replace('FROM products p', 'FROM products p LEFT JOIN stock s ON s.product_id = p.id AND s.warehouse_id = ?').replace('SELECT p.*,', 'SELECT p.*, s.quantity,')
  const order = 'IFNULL(p.priority_order, 0), p.name COLLATE NOCASE'
  if (browse && !q) {
    const categoryId = params.get('categoryId')
    const rows = await ctx.db.getAllAsync<SaleRow>(
      `${from} WHERE p.status = 'active' ${categoryId ? 'AND p.category_id = ?' : ''} ORDER BY ${order} LIMIT 120`,
      ...(categoryId ? [ctx.warehouse.id, categoryId] : [ctx.warehouse.id]),
    )
    return rows.map((r) => saleProductOf(r, null))
  }
  const scanned = await ctx.db.getFirstAsync<{ product_id: string; code: string }>('SELECT product_id, code FROM barcodes WHERE code = ? COLLATE NOCASE', q)
  const search = productSearch(q)
  const rows = await ctx.db.getAllAsync<SaleRow>(
    `${from} WHERE p.status = 'active' AND (p.id = ? OR (${search.sql || '0'}))
      ORDER BY CASE WHEN p.id = ? THEN 0 ELSE 1 END, ${order} LIMIT 40`,
    ctx.warehouse.id, scanned?.product_id ?? '', ...search.args, scanned?.product_id ?? '',
  )
  return rows.map((r) => saleProductOf(r, r.id === scanned?.product_id ? scanned.code : null))
}

// ---- Customers ----

interface CustomerRow {
  id: string
  code: string | null
  name: string
  phone: string | null
  email: string | null
  gstin: string | null
  state_code: string | null
  address_line1: string | null
  address_line2: string | null
  city: string | null
  postal_code: string | null
  customer_type: CustomerType
  opening_paise: number
  credit_limit_paise: number | null
  balance_paise: number
  is_active: number
}

const creditAvailableOf = (c: CustomerRow) => (c.credit_limit_paise && c.credit_limit_paise > 0 ? toRupees(c.credit_limit_paise - c.balance_paise) : null)

async function unusedCreditPaise(db: SQLite.SQLiteDatabase, customerId: string): Promise<number> {
  const row = await db.getFirstAsync<{ n: number | null }>('SELECT SUM(unallocated_paise) AS n FROM payments WHERE customer_id = ? AND unallocated_paise > 0', customerId)
  return row?.n ?? 0
}

async function customerView(db: SQLite.SQLiteDatabase, c: CustomerRow): Promise<CustomerView> {
  return {
    id: c.id,
    code: c.code,
    name: c.name,
    phone: c.phone,
    email: c.email,
    gstin: c.gstin,
    stateCode: c.state_code,
    addressLine1: c.address_line1,
    addressLine2: c.address_line2,
    city: c.city,
    postalCode: c.postal_code,
    customerType: c.customer_type,
    creditLimit: c.credit_limit_paise === null ? null : toRupees(c.credit_limit_paise),
    openingBalance: toRupees(c.opening_paise),
    balance: toRupees(c.balance_paise),
    creditAvailable: creditAvailableOf(c),
    unusedCredit: toRupees(await unusedCreditPaise(db, c.id)),
    isActive: c.is_active === 1,
    version: 1,
  }
}

async function customerRow(db: SQLite.SQLiteDatabase, id: string): Promise<CustomerRow | null> {
  return db.getFirstAsync<CustomerRow>('SELECT * FROM customers WHERE id = ?', id)
}

export async function getCustomer(ctx: Ctx, id: string): Promise<CustomerView> {
  need(ctx, { feature: 'CUSTOMERS', permission: 'customers.view' })
  const c = await customerRow(ctx.db, id)
  if (!c) throw notFound('This customer')
  return customerView(ctx.db, c)
}

function customerFilter(q: string | null) {
  const parts: string[] = []
  const args: string[] = []
  const word = q?.trim()
  if (word) {
    parts.push("(name LIKE ? ESCAPE '\\' OR phone LIKE ? ESCAPE '\\' OR code LIKE ? ESCAPE '\\' OR gstin LIKE ? ESCAPE '\\')")
    const like = likeWord(word)
    args.push(like, like, like, like)
  }
  return { parts, args }
}

export async function listCustomers(ctx: Ctx, params: URLSearchParams) {
  need(ctx, { feature: 'CUSTOMERS', permission: 'customers.view' })
  const { page, pageSize, offset } = paging(params)
  const { parts, args } = customerFilter(params.get('q'))
  const status = params.get('status') ?? 'active'
  if (status === 'active') parts.push('is_active = 1')
  else if (status === 'inactive') parts.push('is_active = 0')
  if (params.get('due') === 'true') {
    // A staff phone's dues are the bills made on it (design 11 §6); the owner's phone sees every due.
    if (onMainPhone(ctx)) parts.push('balance_paise > 0')
    else {
      parts.push("id IN (SELECT customer_id FROM invoices WHERE status = 'posted' AND due_paise > 0 AND phone_id = ?)")
      args.push(ctx.phone.id ?? '')
    }
  }
  const where = parts.length ? `WHERE ${parts.join(' AND ')}` : ''
  const total = await ctx.db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM customers ${where}`, ...args)
  const rows = await ctx.db.getAllAsync<CustomerRow>(`SELECT * FROM customers ${where} ORDER BY name COLLATE NOCASE, id LIMIT ? OFFSET ?`, ...args, pageSize, offset)
  const items: CustomerListItem[] = rows.map((c) => ({
    id: c.id,
    code: c.code,
    name: c.name,
    phone: c.phone,
    gstin: c.gstin,
    customerType: c.customer_type,
    creditLimit: c.credit_limit_paise === null ? null : toRupees(c.credit_limit_paise),
    balance: toRupees(c.balance_paise),
    isActive: c.is_active === 1,
  }))
  return paged(items, page, pageSize, total?.n ?? 0)
}

/** GET /customers/lookup: the customer search of the billing screen (top 10 active). */
export async function lookupCustomers(ctx: Ctx, q: string | null): Promise<CustomerPick[]> {
  need(ctx, { feature: 'CUSTOMERS', permission: 'sales.invoice.create' })
  if (!q?.trim()) return []
  const { parts, args } = customerFilter(q)
  const rows = await ctx.db.getAllAsync<CustomerRow>(`SELECT * FROM customers WHERE is_active = 1 AND ${parts.join(' AND ')} ORDER BY name COLLATE NOCASE LIMIT 10`, ...args)
  const picks: CustomerPick[] = []
  for (const c of rows) {
    picks.push({ id: c.id, name: c.name, phone: c.phone, gstin: c.gstin, stateCode: c.state_code, balance: toRupees(c.balance_paise), creditAvailable: creditAvailableOf(c), unusedCredit: toRupees(await unusedCreditPaise(ctx.db, c.id)) })
  }
  return picks
}

const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/
const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'

/** The GSTIN check character (mod 36), as the server's Gstin.cs. */
export function gstinValid(gstin: string): boolean {
  if (!GSTIN.test(gstin) || !gstStates.some((s) => s.code === gstin.slice(0, 2))) return false
  let sum = 0
  for (let i = 0; i < 14; i++) {
    const product = GSTIN_CHARS.indexOf(gstin[i]!) * (i % 2 === 0 ? 1 : 2)
    sum += Math.floor(product / 36) + (product % 36)
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36] === gstin[14]
}

/** POST /customers and PUT /customers/{id}. */
export async function saveCustomer(ctx: Ctx, id: string | null, body: CustomerRequest): Promise<CustomerView> {
  need(ctx, { feature: 'CUSTOMERS', permission: 'customers.manage' })
  const existing = id ? await customerRow(ctx.db, id) : null
  if (id && !existing) throw notFound('This customer')
  const name = text(body.name, 'name', 200, 'The name')
  if (!name) throw invalid('name', 'Enter the customer’s name.')
  const code = text(body.code, 'code', 20, 'The code')?.toUpperCase() ?? null
  if (code && (await ctx.db.getFirstAsync('SELECT id FROM customers WHERE code = ? AND id <> ?', code, id ?? ''))) throw conflict('duplicate_customer_code', 'Another customer already has this code.')
  let phone = text(body.phone, 'phone', 20, 'The phone number')?.replace(/[\s-]/g, '') ?? null
  if (phone && !/^\+?[0-9]{10,15}$/.test(phone)) throw invalid('phone', 'Enter a phone number of 10 to 15 digits.')
  if (phone === '') phone = null
  const email = text(body.email, 'email', 254, 'The e-mail')
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw invalid('email', 'Enter a valid e-mail address.')
  const gstin = text(body.gstin, 'gstin', 15, 'The GSTIN')?.toUpperCase() ?? null
  if (gstin && !gstinValid(gstin)) throw invalid('gstin', 'This GSTIN is not valid.')
  let stateCode = text(body.stateCode, 'stateCode', 2, 'The state')
  if (stateCode && !gstStates.some((s) => s.code === stateCode)) throw invalid('stateCode', 'Choose a state from the list.')
  if (gstin) {
    if (stateCode && stateCode !== gstin.slice(0, 2)) throw invalid('stateCode', 'The state must match the GSTIN.')
    stateCode = gstin.slice(0, 2)
  }
  const type: CustomerType = body.customerType ?? existing?.customer_type ?? 'retail'
  if (!['retail', 'wholesale', 'business'].includes(type)) throw invalid('customerType', 'Choose retail, wholesale or business.')
  const postalCode = text(body.postalCode, 'postalCode', 6, 'The PIN code')
  if (postalCode && !/^[0-9]{6}$/.test(postalCode)) throw invalid('postalCode', 'A PIN code has 6 digits.')

  let creditLimitPaise = existing?.credit_limit_paise ?? null
  if (body.creditLimit !== undefined) {
    const next = body.creditLimit === null ? null : toPaise(money(body.creditLimit, 'creditLimit', 'the credit limit')) || null
    if (next !== creditLimitPaise) {
      if (!has(ctx, 'customers.credit_limit.manage')) throw new Problem(403, 'You may not change the credit limit.', 'permission_denied', undefined, { permission: 'customers.credit_limit.manage' })
      creditLimitPaise = next
    }
  }
  const openingPaise = existing ? existing.opening_paise : toPaise(Number(body.openingBalance ?? 0))
  if (!Number.isFinite(openingPaise)) throw invalid('openingBalance', 'Enter the opening balance as a number.')

  const now = new Date().toISOString()
  const customerId = id ?? uuidv7()
  const values = [
    code, name, phone, email, gstin, stateCode, text(body.addressLine1, 'addressLine1', 200, 'The address'), text(body.addressLine2, 'addressLine2', 200, 'The address'),
    text(body.city, 'city', 100, 'The city'), postalCode, type, creditLimitPaise, body.isActive === false ? 0 : 1, now,
  ]
  await ctx.db.withExclusiveTransactionAsync(async (txn) => {
    if (existing) {
      await txn.runAsync(
        `UPDATE customers SET code = ?, name = ?, phone = ?, email = ?, gstin = ?, state_code = ?, address_line1 = ?, address_line2 = ?, city = ?,
           postal_code = ?, customer_type = ?, credit_limit_paise = ?, is_active = ?, updated_at = ? WHERE id = ?`,
        ...values, customerId,
      )
    } else {
      await txn.runAsync(
        `INSERT INTO customers (code, name, phone, email, gstin, state_code, address_line1, address_line2, city, postal_code, customer_type, credit_limit_paise,
           is_active, updated_at, id, created_at, opening_paise) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ...values, customerId, now, openingPaise,
      )
      if (openingPaise !== 0) {
        await postLedger(txn, ctx.phone.id, customerId, { type: 'opening', refType: 'customer', refId: customerId, refNo: null, debit: Math.max(openingPaise, 0), credit: Math.max(-openingPaise, 0), narration: 'Opening balance' })
      }
    }
    await audit(ctx, existing ? 'customer.updated' : 'customer.created', { id: customerId, name }, txn)
  })
  return getCustomer(ctx, customerId)
}

interface LedgerPost {
  type: LedgerEntryView['entryType']
  refType: string
  refId: string
  refNo: string | null
  debit: number
  credit: number
  narration: string | null
}

/** One entry in the customer's account; their balance moves with it. Returns the balance after it (paise). */
async function postLedger(txn: SQLite.SQLiteDatabase, phoneId: string | null, customerId: string, entry: LedgerPost): Promise<number> {
  const row = await txn.getFirstAsync<{ balance_paise: number }>('SELECT balance_paise FROM customers WHERE id = ?', customerId)
  const after = (row?.balance_paise ?? 0) + entry.debit - entry.credit
  await txn.runAsync('UPDATE customers SET balance_paise = ?, updated_at = ? WHERE id = ?', after, new Date().toISOString(), customerId)
  await txn.runAsync(
    `INSERT INTO customer_ledger (id, customer_id, at, entry_type, reference_type, reference_id, reference_no, debit_paise, credit_paise, balance_after_paise, note, phone_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    uuidv7(), customerId, new Date().toISOString(), entry.type, entry.refType, entry.refId, entry.refNo, entry.debit, entry.credit, after, entry.narration, phoneId,
  )
  return after
}

export async function customerLedger(ctx: Ctx, customerId: string, params: URLSearchParams): Promise<CustomerLedgerView> {
  const customer = await getCustomer(ctx, customerId)
  const { page, pageSize, offset } = paging(params)
  const own = ownPhoneRows(ctx)
  const total = await ctx.db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM customer_ledger WHERE customer_id = ?${own.sql}`, customerId, ...own.args)
  const rows = await ctx.db.getAllAsync<{ id: string; at: string; entry_type: LedgerEntryView['entryType']; reference_type: string; reference_id: string; reference_no: string | null; debit_paise: number; credit_paise: number; balance_after_paise: number; note: string | null }>(
    `SELECT * FROM customer_ledger WHERE customer_id = ?${own.sql} ORDER BY at DESC, id DESC LIMIT ? OFFSET ?`,
    customerId, ...own.args, pageSize, offset,
  )
  const entries: LedgerEntryView[] = rows.map((r) => ({
    id: r.id,
    entryDate: dateOf(r.at),
    entryType: r.entry_type,
    debit: toRupees(r.debit_paise),
    credit: toRupees(r.credit_paise),
    balanceAfter: toRupees(r.balance_after_paise),
    referenceType: r.reference_type,
    referenceId: r.reference_id,
    referenceNo: r.reference_no,
    narration: r.note,
  }))
  return { customer, entries: paged(entries, page, pageSize, total?.n ?? 0) }
}

// ---- Bills ----

const paymentStatusOf = (grand: number, due: number): InvoiceView['paymentStatus'] => (due <= 0 ? 'paid' : due >= grand ? 'unpaid' : 'partial')

/** Puts a payment on a saved bill: its payments, amount paid and due. */
async function addToInvoice(txn: SQLite.SQLiteDatabase, invoiceId: string, payment: InvoicePaymentView): Promise<void> {
  const row = await txn.getFirstAsync<{ data: string }>('SELECT data FROM invoices WHERE id = ?', invoiceId)
  if (!row) return
  const view = JSON.parse(row.data) as InvoiceView
  view.payments.push(payment)
  view.amountPaid = toRupees(toPaise(view.amountPaid) + toPaise(payment.amount))
  view.amountDue = toRupees(toPaise(view.grandTotal) - toPaise(view.amountPaid))
  view.paymentStatus = paymentStatusOf(view.grandTotal, view.amountDue)
  await txn.runAsync('UPDATE invoices SET data = ?, due_paise = ? WHERE id = ?', JSON.stringify(view), toPaise(view.amountDue), invoiceId)
}

/** Records part of a payment against a bill, in the payment's own record too. */
async function allocate(txn: SQLite.SQLiteDatabase, paymentId: string, invoiceId: string, invoiceNo: string, amountPaise: number): Promise<void> {
  await txn.runAsync(
    'INSERT INTO payment_allocations (payment_id, invoice_id, amount_paise) VALUES (?, ?, ?) ON CONFLICT (payment_id, invoice_id) DO UPDATE SET amount_paise = amount_paise + excluded.amount_paise',
    paymentId, invoiceId, amountPaise,
  )
  const row = await txn.getFirstAsync<{ data: string; unallocated_paise: number }>('SELECT data, unallocated_paise FROM payments WHERE id = ?', paymentId)
  if (!row) return
  const view = JSON.parse(row.data) as PaymentView
  const unallocated = row.unallocated_paise - amountPaise
  view.unallocated = toRupees(unallocated)
  view.allocations.push({ invoiceId, invoiceNo, amount: toRupees(amountPaise), released: false })
  await txn.runAsync('UPDATE payments SET data = ?, unallocated_paise = ? WHERE id = ?', JSON.stringify(view), unallocated, paymentId)
}

interface NewPayment {
  kind: PaymentKind
  customerId: string | null
  customerName: string | null
  method: MethodRow
  amountPaise: number
  reference: string | null
  clientTransactionId: string
}

async function insertPayment(txn: SQLite.SQLiteDatabase, ctx: Ctx, p: NewPayment): Promise<PaymentView> {
  const id = uuidv7()
  const now = new Date().toISOString()
  const view: PaymentView = {
    id,
    receiptNo: await nextNumber(txn, 'RCT', localDate(), ctx.phone.series),
    paymentKind: p.kind,
    paymentDate: localDate(),
    customerId: p.customerId,
    customerName: p.customerName,
    method: p.method.name,
    amount: toRupees(p.amountPaise),
    unallocated: p.kind === 'refund' ? 0 : toRupees(p.amountPaise),
    reference: p.reference,
    allocations: [],
  }
  await txn.runAsync(
    'INSERT INTO payments (id, receipt_no, client_transaction_id, customer_id, method_id, amount_paise, unallocated_paise, created_by, created_at, data, phone_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id, view.receiptNo, p.clientTransactionId, p.customerId, p.method.id, p.kind === 'refund' ? -p.amountPaise : p.amountPaise, toPaise(view.unallocated), ctx.actor.user.id, now, JSON.stringify(view), ctx.phone.id,
  )
  return view
}

async function findMethod(db: SQLite.SQLiteDatabase, id: string | null | undefined, field: string): Promise<MethodRow> {
  const method = id ? await db.getFirstAsync<MethodRow>('SELECT * FROM payment_methods WHERE id = ? AND is_active = 1', id) : null
  if (!method) throw invalid(field, 'Choose how the customer paid.')
  return method
}

function checkReference(method: MethodRow, reference: string | null | undefined, field: string): string | null {
  const clean = reference?.trim() || null
  if (method.requires_reference && !clean) throw invalid(field, 'Enter the reference number.')
  if (clean && clean.length > 50) throw invalid(field, 'The reference can have at most 50 characters.')
  return clean
}

interface PlannedLine {
  product: ProductRow
  quantity: number
  price: number
  listPrice: number
  changed: boolean
  discountPercent: number
  discountAmount: number | null
}

export async function getInvoice(ctx: Ctx, id: string): Promise<InvoiceView> {
  need(ctx, { feature: 'SALES', permission: 'sales.view' })
  // A staff phone sees and cancels only the bills made on it (design 11 §6).
  const own = ownPhoneRows(ctx)
  const row = await ctx.db.getFirstAsync<{ data: string }>(`SELECT data FROM invoices WHERE id = ?${own.sql}`, id, ...own.args)
  if (!row) throw notFound('This bill')
  const view = JSON.parse(row.data) as InvoiceView
  return { ...view, canCancel: has(ctx, 'sales.invoice.cancel') && view.status === 'posted' }
}

export async function listInvoices(ctx: Ctx, params: URLSearchParams) {
  need(ctx, { feature: 'SALES', permission: 'sales.view' })
  const { page, pageSize, offset } = paging(params)
  const q = params.get('q')?.trim()
  const own = ownPhoneRows(ctx)
  const where = `WHERE 1 = 1${q ? " AND search_text LIKE ? ESCAPE '\\'" : ''}${own.sql}`
  const args = [...(q ? [likeWord(q.toLowerCase())] : []), ...own.args]
  const total = await ctx.db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM invoices ${where}`, ...args)
  const rows = await ctx.db.getAllAsync<{ data: string }>(`SELECT data FROM invoices ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`, ...args, pageSize, offset)
  const items: InvoiceListItem[] = rows.map((r) => {
    const v = JSON.parse(r.data) as InvoiceView
    return {
      id: v.id,
      invoiceNo: v.invoiceNo,
      invoiceDate: v.invoiceDate,
      createdAt: v.createdAt,
      invoiceType: v.invoiceType,
      status: v.status,
      paymentStatus: v.paymentStatus,
      customerId: v.customerId,
      customerName: v.customerName,
      customerPhone: v.customerPhone,
      lineCount: v.lines.length,
      grandTotal: v.grandTotal,
      amountPaid: v.amountPaid,
      amountDue: v.amountDue,
    }
  })
  return paged(items, page, pageSize, total?.n ?? 0)
}

const priceDenied = (message: string, line: number) => new Problem(403, message, 'permission_denied', undefined, { permission: 'sales.price.override', line })
const discountDenied = (limit: number, line?: number) =>
  new Problem(403, `Discounts above ${limit}% need a manager's permission.`, 'permission_denied', undefined, { permission: 'sales.discount.above_limit', line })

/** POST /sales/invoices: a bill, its stock, its payments and the customer's account, all at once. */
export async function createInvoice(ctx: Ctx, body: CreateInvoiceRequest): Promise<{ view: InvoiceView; created: boolean }> {
  need(ctx, { feature: 'SALES', permission: 'sales.invoice.create' })
  if (!body.clientTransactionId) throw invalid('clientTransactionId', 'The billing screen must send a transaction id.')
  const done = await ctx.db.getFirstAsync<{ id: string }>('SELECT id FROM invoices WHERE client_transaction_id = ?', body.clientTransactionId)
  if (done) return { view: await getInvoice(ctx, done.id), created: false }
  if (body.warehouseId !== ctx.warehouse.id) throw invalid('warehouseId', 'Choose the warehouse you are selling from.')

  let customer: CustomerRow | null = null
  if (body.customerId) {
    need(ctx, { feature: 'CUSTOMERS' })
    customer = await customerRow(ctx.db, body.customerId)
    if (!customer?.is_active) throw invalid('customerId', 'This customer was not found or is inactive.')
  }
  const walkInName = text(body.customerName, 'customerName', 200, 'The name')
  const walkInPhone = text(body.customerPhone, 'customerPhone', 20, 'The phone number')
  const walkInEmail = text(body.customerEmail, 'customerEmail', 254, 'The e-mail')
  if (walkInEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(walkInEmail)) throw invalid('customerEmail', 'Enter a valid e-mail address.')
  const notes = text(body.notes, 'notes', 500, 'The note')
  if (!body.lines?.length) throw invalid('lines', 'Add at least one product.')
  if (body.lines.length > 300) throw invalid('lines', 'A bill can have at most 300 lines.')
  if ((body.payments?.length ?? 0) > 6) throw invalid('payments', 'Use at most 6 payments on one bill.')

  const settings = await salesSettings()
  const planned: PlannedLine[] = []
  for (const [i, line] of body.lines.entries()) {
    const product = await productRow(ctx.db, line.productId)
    if (!product || product.status !== 'active') throw invalid(`lines[${i}].productId`, 'This product was not found or is not active.')
    if (line.unitId && line.unitId !== product.base_unit_id) throw invalid(`lines[${i}].unitId`, `${product.name} is not sold in this unit.`)
    if (line.batchId) throw invalid(`lines[${i}].batchId`, 'Batches need the website.')
    const quantity = Number(line.quantity)
    if (!Number.isFinite(quantity) || quantity <= 0) throw invalid(`lines[${i}].quantity`, 'Enter a quantity more than 0.')
    if (!decimalsOk(quantity, product.unit_decimals)) throw invalid(`lines[${i}].quantity`, product.unit_decimals === 0 ? `${product.unit_code} is sold in whole numbers.` : `Use at most ${product.unit_decimals} decimals.`)
    const listPrice = toRupees(product.selling_paise)
    const price = line.unitPrice === null || line.unitPrice === undefined ? listPrice : money(line.unitPrice, `lines[${i}].unitPrice`, 'the price')
    const changed = toPaise(price) !== product.selling_paise
    const belowMin = product.min_selling_paise !== null && toPaise(price) < product.min_selling_paise
    if ((belowMin || (changed && !settings.allowPriceEdit)) && !has(ctx, 'sales.price.override')) {
      throw priceDenied(belowMin ? `${product.name}: the price is below the minimum selling price.` : `${product.name}: you may not change the selling price.`, i)
    }
    if (product.price_includes_tax && product.mrp_paise !== null && toPaise(price) > product.mrp_paise) throw invalid(`lines[${i}].unitPrice`, `The price cannot be above the MRP (${toRupees(product.mrp_paise)}).`)

    let discountPercent = 0
    let discountAmount: number | null = null
    if (line.discountAmount !== null && line.discountAmount !== undefined && Number(line.discountAmount) !== 0) {
      discountAmount = money(line.discountAmount, `lines[${i}].discountAmount`, 'the discount')
    } else if (line.discountPercent) {
      discountPercent = Number(line.discountPercent)
      if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 100 || !decimalsOk(discountPercent, 2)) throw invalid(`lines[${i}].discountPercent`, 'A discount is 0 to 100 percent.')
    }
    const gross = round(quantity * price, 2)
    const effective = discountAmount !== null ? (gross > 0 ? (discountAmount * 100) / gross : 0) : discountPercent
    if (effective > settings.discountLimitPercent + 1e-9 && !has(ctx, 'sales.discount.above_limit')) throw discountDenied(settings.discountLimitPercent, i)
    planned.push({ product, quantity, price, listPrice, changed, discountPercent, discountAmount })
  }

  const { business, chargeTax, sellerStateCode } = await taxRules(ctx)
  const placeOfSupply = customer?.state_code ?? sellerStateCode ?? ''
  const interstate = chargeTax && !!sellerStateCode && !!customer?.state_code && customer.state_code !== sellerStateCode
  const invoiceDiscount = body.invoiceDiscount ? money(body.invoiceDiscount, 'invoiceDiscount', 'the bill discount') : 0

  let bill: ReturnType<typeof calculateBill>
  try {
    bill = calculateBill({
      lines: planned.map((l) => ({ quantity: l.quantity, unitPrice: l.price, discountPercent: l.discountPercent, discountAmount: l.discountAmount, gstRate: l.product.gst_rate, priceIncludesTax: l.product.price_includes_tax === 1 })),
      invoiceDiscount,
      interstate,
      chargeTax,
      roundOff: settings.roundOff,
    })
  } catch (error) {
    if (error instanceof BillError) throw invalid(error.message.startsWith('Line') ? 'lines' : 'invoiceDiscount', error.message)
    throw error
  }
  const afterItems = bill.subtotal - bill.itemDiscountTotal
  if (invoiceDiscount > 0 && afterItems > 0 && (invoiceDiscount * 100) / afterItems > settings.discountLimitPercent + 1e-9 && !has(ctx, 'sales.discount.above_limit')) throw discountDenied(settings.discountLimitPercent)

  const payments: { method: MethodRow; amountPaise: number; reference: string | null }[] = []
  for (const [i, p] of (body.payments ?? []).entries()) {
    const method = await findMethod(ctx.db, p.paymentMethodId, `payments[${i}].paymentMethodId`)
    const amount = money(p.amount, `payments[${i}].amount`, 'the amount', { allowZero: false })
    payments.push({ method, amountPaise: toPaise(amount), reference: checkReference(method, p.reference, `payments[${i}].reference`) })
  }
  const grandPaise = toPaise(bill.grandTotal)
  const paidPaise = payments.reduce((sum, p) => sum + p.amountPaise, 0)

  if (!customer) {
    if (paidPaise > grandPaise) throw rule('overpayment', `The payments (${toRupees(paidPaise)}) are more than the bill (${bill.grandTotal}). Enter the amount kept, not the cash handed over.`)
    if (paidPaise < grandPaise) throw rule('credit_not_allowed', 'A walk-in sale must be paid in full. Choose a customer to sell on credit.')
  }
  const advances = customer && body.useCredit
    ? await ctx.db.getAllAsync<{ id: string; unallocated_paise: number }>('SELECT id, unallocated_paise FROM payments WHERE customer_id = ? AND unallocated_paise > 0 ORDER BY created_at', customer.id)
    : []
  if (customer) {
    const creditUsed = Math.min(advances.reduce((sum, a) => sum + a.unallocated_paise, 0), grandPaise)
    const due = grandPaise - creditUsed - paidPaise
    const limit = customer.credit_limit_paise ?? 0
    if (due > 0 && limit <= 0) throw rule('credit_not_allowed', `${customer.name} has no credit limit, so the bill must be paid in full (${toRupees(due)} short).`)
    const after = customer.balance_paise + grandPaise - paidPaise
    if (due > 0 && after > limit) {
      throw rule('credit_limit_exceeded', `This bill takes ${customer.name} over their credit limit of ${toRupees(limit)} (balance after the bill: ${toRupees(after)}).`, { balance: toRupees(customer.balance_paise), creditLimit: toRupees(limit), due: toRupees(due) })
    }
  }

  const id = uuidv7()
  const now = new Date().toISOString()
  const today = localDate()
  const extras = (await getShopMeta<{ pan: string | null; addressLine2: string | null }>('businessExtras')) ?? { pan: null, addressLine2: null }
  let saved: InvoiceView | null = null

  await ctx.db.withExclusiveTransactionAsync(async (txn) => {
    const outgoing = new Map<string, { quantity: number; name: string }>()
    for (const l of planned) outgoing.set(l.product.id, { quantity: (outgoing.get(l.product.id)?.quantity ?? 0) + l.quantity, name: l.product.name })
    await checkStock(txn, ctx, outgoing)
    const invoiceNo = await nextNumber(txn, 'INV', today, ctx.phone.series)

    const lines: InvoiceLineView[] = []
    for (const [i, l] of planned.entries()) {
      const costPaise = await postMovement(txn, ctx, { productId: l.product.id, quantity: -l.quantity, unitCostPaise: null, movementType: 'sale', documentType: 'sales_invoice', documentId: id, documentNo: invoiceNo })
      const r = bill.lines[i]!
      lines.push({
        lineNo: i + 1,
        productId: l.product.id,
        productName: l.product.name,
        hsnCode: l.product.hsn_code,
        batchNo: null,
        expiryDate: null,
        unitCode: l.product.unit_code,
        quantity: l.quantity,
        mrp: l.product.mrp_paise === null ? null : toRupees(l.product.mrp_paise),
        unitPrice: l.price,
        priceOverridden: l.changed,
        discountPercent: l.discountAmount !== null ? 0 : l.discountPercent,
        discountAmount: r.lineDiscount,
        invoiceDiscountShare: r.invoiceDiscountShare,
        taxableAmount: r.taxable,
        gstRate: r.taxRate,
        cgstAmount: r.cgst,
        sgstAmount: r.sgst,
        igstAmount: r.igst,
        lineTotal: r.lineTotal,
      })
      await txn.runAsync(
        'INSERT INTO invoice_lines (invoice_id, line_no, product_id, base_quantity, taxable_paise, total_paise, cost_paise) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id, i + 1, l.product.id, l.quantity, toPaise(r.taxable), toPaise(r.lineTotal), Math.round(l.quantity * costPaise),
      )
    }

    const address = [business?.addressLine1, extras.addressLine2, business?.city, business?.postalCode].filter(Boolean).join(', ') || null
    const view: InvoiceView = {
      id,
      invoiceNo,
      invoiceType: chargeTax ? 'tax_invoice' : 'bill_of_supply',
      invoiceDate: today,
      createdAt: now,
      createdByName: ctx.actor.user.fullName,
      status: 'posted',
      paymentStatus: grandPaise === 0 ? 'paid' : 'unpaid',
      seller: { name: business?.legalName ?? '', gstin: business?.gstin ?? null, pan: extras.pan, stateCode: sellerStateCode, address, phone: business?.phone ?? null, branchName: ctx.branch.name },
      warehouseId: ctx.warehouse.id,
      customerId: customer?.id ?? null,
      customerName: customer?.name ?? walkInName,
      customerPhone: customer?.phone ?? walkInPhone,
      customerGstin: customer?.gstin ?? null,
      billingAddress: customer ? [customer.address_line1, customer.address_line2, customer.city, customer.postal_code].filter(Boolean).join(', ') || null : null,
      placeOfSupply,
      isInterstate: interstate,
      lines,
      taxSummary: bill.taxSummary,
      subtotal: bill.subtotal,
      itemDiscountTotal: bill.itemDiscountTotal,
      invoiceDiscount: bill.invoiceDiscount,
      taxableAmount: bill.taxable,
      cgstAmount: bill.cgst,
      sgstAmount: bill.sgst,
      igstAmount: bill.igst,
      roundOff: bill.roundOff,
      grandTotal: bill.grandTotal,
      amountPaid: 0,
      amountDue: bill.grandTotal,
      payments: [],
      notes,
      cancelledAt: null,
      cancelReason: null,
      canCancel: false,
    }
    const search = [invoiceNo, view.customerName, view.customerPhone].filter(Boolean).join(' ').toLowerCase()
    await txn.runAsync(
      'INSERT INTO invoices (id, invoice_no, client_transaction_id, customer_id, created_by, created_at, status, grand_paise, due_paise, search_text, data, phone_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, invoiceNo, body.clientTransactionId, customer?.id ?? null, ctx.actor.user.id, now, 'posted', grandPaise, grandPaise, search, JSON.stringify(view), ctx.phone.id,
    )
    if (customer && grandPaise > 0) await postLedger(txn, ctx.phone.id, customer.id, { type: 'invoice', refType: 'sales_invoice', refId: id, refNo: invoiceNo, debit: grandPaise, credit: 0, narration: null })

    let remaining = grandPaise
    // Unused advances first, when the cashier chose to use them, then the money paid now.
    for (const advance of advances) {
      if (remaining <= 0) break
      const amount = Math.min(advance.unallocated_paise, remaining)
      const p = JSON.parse((await txn.getFirstAsync<{ data: string }>('SELECT data FROM payments WHERE id = ?', advance.id))!.data) as PaymentView
      await allocate(txn, advance.id, id, invoiceNo, amount)
      await addToInvoice(txn, id, { paymentId: advance.id, receiptNo: p.receiptNo, method: p.method, amount: toRupees(amount), reference: p.reference, at: now, released: false })
      remaining -= amount
    }
    for (const p of payments) {
      const payment = await insertPayment(txn, ctx, { kind: 'receipt', customerId: customer?.id ?? null, customerName: customer?.name ?? view.customerName, method: p.method, amountPaise: p.amountPaise, reference: p.reference, clientTransactionId: uuidv7() })
      if (customer) await postLedger(txn, ctx.phone.id, customer.id, { type: 'receipt', refType: 'sales_payment', refId: payment.id, refNo: payment.receiptNo, debit: 0, credit: p.amountPaise, narration: `${p.method.name} for ${invoiceNo}` })
      const amount = Math.min(p.amountPaise, remaining)
      if (amount > 0) {
        await allocate(txn, payment.id, id, invoiceNo, amount)
        await addToInvoice(txn, id, { paymentId: payment.id, receiptNo: payment.receiptNo, method: p.method.name, amount: toRupees(amount), reference: p.reference, at: now, released: false })
        remaining -= amount
      }
    }
    await audit(ctx, 'invoice.created', { invoiceNo, grandTotal: bill.grandTotal }, txn)
    saved = JSON.parse((await txn.getFirstAsync<{ data: string }>('SELECT data FROM invoices WHERE id = ?', id))!.data) as InvoiceView
  })
  return { view: { ...saved!, canCancel: has(ctx, 'sales.invoice.cancel') }, created: true }
}

/**
 * POST /sales/invoices/{id}/cancel: only in the month the bill was made. Stock comes back at its cost, the account is
 * credited, and the money is kept as the customer's credit or paid back (a walk-in is always paid back). The bill and
 * its number stay.
 */
export async function cancelInvoice(ctx: Ctx, id: string, body: CancelInvoiceRequest): Promise<InvoiceView> {
  need(ctx, { feature: 'SALES', permission: 'sales.invoice.cancel' })
  const reason = text(body.reason, 'reason', 300, 'The reason')
  if (!reason) throw invalid('reason', 'Say why the bill is cancelled.')
  const view = await getInvoice(ctx, id)
  if (view.status === 'cancelled') throw conflict('invalid_status_transition', 'This bill is already cancelled.')
  if (view.invoiceDate.slice(0, 7) !== localDate().slice(0, 7)) throw rule('cancel_period_closed', 'Only bills of this month can be cancelled.')
  const refund = !view.customerId || !!body.refund
  const refundMethod = refund && body.refundMethodId ? await findMethod(ctx.db, body.refundMethodId, 'refundMethodId') : null
  const now = new Date().toISOString()

  await ctx.db.withExclusiveTransactionAsync(async (txn) => {
    const lines = await txn.getAllAsync<{ product_id: string; base_quantity: number; cost_paise: number }>('SELECT product_id, base_quantity, cost_paise FROM invoice_lines WHERE invoice_id = ?', id)
    for (const l of lines) {
      await postMovement(txn, ctx, { productId: l.product_id, quantity: l.base_quantity, unitCostPaise: l.base_quantity > 0 ? l.cost_paise / l.base_quantity : null, movementType: 'sale_cancel', documentType: 'sales_invoice', documentId: id, documentNo: view.invoiceNo })
    }
    const grandPaise = toPaise(view.grandTotal)
    if (view.customerId && grandPaise > 0) await postLedger(txn, ctx.phone.id, view.customerId, { type: 'invoice_cancel', refType: 'sales_invoice', refId: id, refNo: view.invoiceNo, debit: 0, credit: grandPaise, narration: reason })

    const allocations = await txn.getAllAsync<{ payment_id: string; amount_paise: number }>('SELECT payment_id, amount_paise FROM payment_allocations WHERE invoice_id = ?', id)
    for (const a of allocations) {
      const row = await txn.getFirstAsync<{ data: string; unallocated_paise: number; method_id: string }>('SELECT data, unallocated_paise, method_id FROM payments WHERE id = ?', a.payment_id)
      if (!row) continue
      const payment = JSON.parse(row.data) as PaymentView
      payment.allocations = payment.allocations.map((x) => (x.invoiceId === id ? { ...x, released: true } : x))
      // Kept: the money becomes the customer's credit. Paid back: a refund takes it out again.
      const unallocated = refund ? row.unallocated_paise : row.unallocated_paise + a.amount_paise
      payment.unallocated = toRupees(unallocated)
      await txn.runAsync('UPDATE payments SET data = ?, unallocated_paise = ? WHERE id = ?', JSON.stringify(payment), unallocated, a.payment_id)
      if (refund) {
        const method = refundMethod ?? (await findMethod(txn, row.method_id, 'refundMethodId'))
        const back = await insertPayment(txn, ctx, { kind: 'refund', customerId: view.customerId, customerName: view.customerName, method, amountPaise: a.amount_paise, reference: null, clientTransactionId: uuidv7() })
        if (view.customerId) await postLedger(txn, ctx.phone.id, view.customerId, { type: 'refund', refType: 'sales_payment', refId: back.id, refNo: back.receiptNo, debit: a.amount_paise, credit: 0, narration: `Refund for ${view.invoiceNo}` })
      }
    }
    const next: InvoiceView = {
      ...view,
      status: 'cancelled',
      paymentStatus: 'unpaid',
      amountPaid: 0,
      amountDue: 0,
      payments: view.payments.map((p) => ({ ...p, released: true })),
      cancelledAt: now,
      cancelReason: reason,
      canCancel: false,
    }
    await txn.runAsync("UPDATE invoices SET status = 'cancelled', due_paise = 0, data = ? WHERE id = ?", JSON.stringify(next), id)
    await audit(ctx, 'invoice.cancelled', { invoiceNo: view.invoiceNo, reason, refund }, txn)
  })
  return getInvoice(ctx, id)
}

// ---- Payments received ----

/** POST /sales/payments: money from a customer pays their oldest bills first; the rest is kept as advance. */
export async function collectPayment(ctx: Ctx, body: CollectPaymentRequest): Promise<{ answer: PaymentCollected; created: boolean }> {
  need(ctx, { feature: 'SALES', permission: 'sales.payment.collect' })
  need(ctx, { feature: 'CUSTOMERS' })
  if (!body.clientTransactionId) throw invalid('clientTransactionId', 'The screen must send a transaction id.')
  const done = await ctx.db.getFirstAsync<{ data: string; customer_id: string }>('SELECT data, customer_id FROM payments WHERE client_transaction_id = ?', body.clientTransactionId)
  if (done) {
    const c = await customerRow(ctx.db, done.customer_id)
    return { answer: { payment: JSON.parse(done.data) as PaymentView, created: false, customerBalance: toRupees(c?.balance_paise ?? 0) }, created: false }
  }
  const customer = await customerRow(ctx.db, body.customerId)
  if (!customer) throw invalid('customerId', 'This customer was not found.')
  const method = await findMethod(ctx.db, body.paymentMethodId, 'paymentMethodId')
  const amount = money(body.amount, 'amount', 'the amount', { allowZero: false })
  if (amount > 9_999_999_999) throw invalid('amount', 'This amount is too large.')
  const reference = checkReference(method, body.reference, 'reference')

  const own = ownPhoneRows(ctx)
  const dueArgs: string[] = [customer.id, ...own.args]
  let dueFilter = own.sql
  if (body.invoiceId) {
    dueFilter += ' AND id = ?'
    dueArgs.push(body.invoiceId)
  }
  const due = await ctx.db.getAllAsync<{ id: string; invoice_no: string; due_paise: number }>(
    `SELECT id, invoice_no, due_paise FROM invoices WHERE customer_id = ? AND status = 'posted' AND due_paise > 0 ${dueFilter} ORDER BY created_at`,
    ...dueArgs,
  )
  if (body.invoiceId && due.length === 0) throw rule('overpayment', "This invoice is not this customer's, is cancelled or is already paid.")

  let result: PaymentCollected | null = null
  await ctx.db.withExclusiveTransactionAsync(async (txn) => {
    const payment = await insertPayment(txn, ctx, { kind: due.length > 0 ? 'receipt' : 'advance', customerId: customer.id, customerName: customer.name, method, amountPaise: toPaise(amount), reference, clientTransactionId: body.clientTransactionId })
    const balance = await postLedger(txn, ctx.phone.id, customer.id, { type: 'receipt', refType: 'sales_payment', refId: payment.id, refNo: payment.receiptNo, debit: 0, credit: toPaise(amount), narration: `${due.length > 0 ? 'Received' : 'Advance'} by ${method.name}` })
    let left = toPaise(amount)
    for (const invoice of due) {
      if (left <= 0) break
      const part = Math.min(invoice.due_paise, left)
      await allocate(txn, payment.id, invoice.id, invoice.invoice_no, part)
      await addToInvoice(txn, invoice.id, { paymentId: payment.id, receiptNo: payment.receiptNo, method: method.name, amount: toRupees(part), reference, at: new Date().toISOString(), released: false })
      left -= part
    }
    await audit(ctx, 'payment.collected', { receiptNo: payment.receiptNo, amount }, txn)
    const saved = JSON.parse((await txn.getFirstAsync<{ data: string }>('SELECT data FROM payments WHERE id = ?', payment.id))!.data) as PaymentView
    result = { payment: saved, created: true, customerBalance: toRupees(balance) }
  })
  return { answer: result!, created: true }
}
