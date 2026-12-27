import type { CreateInvoiceRequest, CustomerPick, SaleProduct, SyncCustomer } from '@ims/shared'
import * as Crypto from 'expo-crypto'
import { enqueue, takeNextNumber } from './outbox'
import { addLocalCustomer, moveLocalBalance, takeStock } from './store'
import { getSyncState, refreshLocalState, storedDevice, syncNow } from './sync'

/**
 * Work saved on the phone when the server cannot be reached (docs/design/05 §3.2). Each goes to the outbox with the
 * same id an online try used, the saved copy changes at once (stock, the customer's balance), and a sync is started
 * in case the internet is already back. The server checks every rule again when it arrives.
 */

export class OfflineNotReady extends Error {
  constructor(message = 'No internet, and this phone is not set up for offline billing. Connect once to download the products, then bills can be made offline.') {
    super(message)
    this.name = 'OfflineNotReady'
  }
}

/** A UUID version 7 (time first), the kind the server uses: ids made on phones sort by time like the server's. */
export function uuidv7(): string {
  const bytes = Crypto.getRandomBytes(16)
  const ms = Date.now()
  for (let i = 0; i < 6; i++) bytes[i] = Math.floor(ms / 2 ** (8 * (5 - i))) & 0xff
  bytes[6] = (bytes[6]! & 0x0f) | 0x70
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const h = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

/** "2026-12-27" in the phone's own time (the business's day, for a phone in India). */
export function localDate(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

async function readyDevice(tenantId: string) {
  const device = await storedDevice(tenantId)
  if (!getSyncState().offlineReady || !device) throw new OfflineNotReady()
  if (device.revoked) throw new OfflineNotReady('This phone was switched off for offline billing by your Owner. Connect to the internet to bill.')
  return device
}

export interface OfflineBill {
  number: string
  total: number
  customerName: string | null
  customerPhone: string | null
}

/** Saves a bill on the phone with the phone's next bill number. */
export async function saveOfflineBill(input: {
  tenantId: string
  userId: string
  request: CreateInvoiceRequest
  products: SaleProduct[]
  total: number
  customer: CustomerPick | null
  /** What goes on the customer's account (the bill less what was paid and the advance used). */
  onCredit: number
}): Promise<OfflineBill> {
  const device = await readyDevice(input.tenantId)
  const serial = input.products.find((p) => p.trackingMode === 'serial')
  if (serial) throw new Error(`${serial.name} needs its serial numbers chosen, which needs the internet. Remove it to bill offline.`)

  const now = new Date()
  const number = await takeNextNumber(device, now)
  const { request } = input
  const byId = new Map(input.products.map((p) => [p.id, p]))
  const lines = request.lines.map((line) => {
    const product = byId.get(line.productId)
    const unit = product?.units.find((u) => u.unitId === line.unitId) ?? product?.units.find((u) => u.isDefault)
    // The price the phone showed is sent as the list price: the server keeps it (with a note) if its price changed since.
    return { productId: line.productId, unitId: unit?.unitId ?? line.unitId ?? null, quantity: line.quantity, unitPrice: unit?.price ?? null, listPrice: unit?.price ?? null, discountPercent: line.discountPercent ?? null, discountAmount: null, factor: unit?.factor ?? 1 }
  })
  const customerName = input.customer?.name ?? request.customerName ?? null
  await enqueue({
    id: request.clientTransactionId,
    tenantId: input.tenantId,
    userId: input.userId,
    operation: 'sales_invoice.create',
    payload: {
      invoiceNo: number,
      invoiceDate: localDate(now),
      warehouseId: request.warehouseId,
      customerId: request.customerId ?? null,
      customerName: request.customerName ?? null,
      customerPhone: request.customerPhone ?? null,
      lines: lines.map(({ factor: _factor, ...line }) => line),
      invoiceDiscount: request.invoiceDiscount ?? null,
      payments: request.payments,
      useCredit: request.useCredit ?? null,
      notes: null,
      total: input.total,
    },
    summary: `Bill ${number} · ${customerName ?? 'Walk-in customer'}`,
    number,
    amount: input.total,
  })
  await takeStock(request.warehouseId, lines.map((l) => ({ productId: l.productId, baseQuantity: l.quantity * l.factor })))
  if (input.customer && input.onCredit !== 0) await moveLocalBalance(input.customer.id, input.onCredit)
  await refreshLocalState()
  void syncNow({ force: true })
  return { number, total: input.total, customerName, customerPhone: input.customer?.phone ?? request.customerPhone ?? null }
}

/** Money received from a customer offline: it goes on their account (the server applies it to their oldest bills). */
export async function saveOfflinePayment(input: {
  tenantId: string
  userId: string
  transactionId: string
  customer: { id: string; name: string }
  paymentMethodId: string
  amount: number
  reference: string | null
}): Promise<void> {
  await readyDevice(input.tenantId)
  await enqueue({
    id: input.transactionId,
    tenantId: input.tenantId,
    userId: input.userId,
    operation: 'sales_payment.create',
    payload: { customerId: input.customer.id, paymentMethodId: input.paymentMethodId, amount: input.amount, reference: input.reference },
    summary: `Payment from ${input.customer.name}`,
    number: null,
    amount: input.amount,
  })
  await moveLocalBalance(input.customer.id, -input.amount)
  await refreshLocalState()
  void syncNow({ force: true })
}

/** A new customer added offline (name and mobile only): billable at once, created on the server with the same id. */
export async function addOfflineCustomer(input: { tenantId: string; userId: string; name: string; phone: string | null }): Promise<CustomerPick> {
  await readyDevice(input.tenantId)
  const id = uuidv7()
  const customer: SyncCustomer = {
    id,
    name: input.name,
    phone: input.phone,
    email: null,
    gstin: null,
    stateCode: null,
    currentBalance: 0,
    creditLimit: null,
    creditAvailable: null,
    unusedCredit: 0,
    isActive: true,
  }
  await enqueue({
    id: uuidv7(),
    tenantId: input.tenantId,
    userId: input.userId,
    operation: 'customer.create',
    payload: { id, name: input.name, phone: input.phone },
    summary: `New customer ${input.name}`,
    number: null,
    amount: null,
  })
  await addLocalCustomer(customer)
  await refreshLocalState()
  void syncNow({ force: true })
  return { id, name: customer.name, phone: customer.phone, gstin: null, stateCode: null, balance: 0, creditAvailable: null, unusedCredit: 0 }
}
