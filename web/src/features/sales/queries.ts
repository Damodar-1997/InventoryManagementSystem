import type { BillingSetup, CustomerType, InvoiceStatus, LedgerEntryView, PaymentKind, PaymentStatus, SalesSettings } from '@ims/shared'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

export const salesKeys = {
  all: ['sales'] as const,
  setup: ['sales', 'setup'] as const,
  settings: ['sales', 'settings'] as const,
  products: (q: string, warehouseId: string) => ['sales', 'products', warehouseId, q] as const,
  invoices: (params: object) => ['sales', 'invoices', params] as const,
  invoice: (id: string) => ['sales', 'invoice', id] as const,
  payments: (params: object) => ['sales', 'payments', params] as const,
}

export const customerKeys = {
  all: ['customers'] as const,
  list: (params: object) => ['customers', 'list', params] as const,
  lookup: (q: string) => ['customers', 'lookup', q] as const,
  detail: (id: string) => ['customers', 'detail', id] as const,
  ledger: (id: string, params: object) => ['customers', 'ledger', id, params] as const,
}

export function useBillingSetup() {
  return useQuery({ queryKey: salesKeys.setup, queryFn: () => api.getJson<BillingSetup>('/api/v1/sales/billing/setup'), staleTime: 5 * 60_000 })
}

export function useSalesSettings(enabled = true) {
  return useQuery({ queryKey: salesKeys.settings, queryFn: () => api.getJson<SalesSettings>('/api/v1/sales/settings'), enabled })
}

export const customerTypeLabels: Record<CustomerType, string> = { retail: 'Retail', wholesale: 'Wholesale', business: 'Business' }
export const invoiceStatusLabels: Record<InvoiceStatus, string> = { posted: 'Issued', cancelled: 'Cancelled' }
export const paymentStatusLabels: Record<PaymentStatus, string> = { unpaid: 'Unpaid', partial: 'Part paid', paid: 'Paid' }
export const paymentStatusVariant = { unpaid: 'danger', partial: 'warning', paid: 'success' } as const
export const paymentKindLabels: Record<PaymentKind, string> = { receipt: 'Receipt', advance: 'Advance', refund: 'Refund' }
export const ledgerTypeLabels: Record<LedgerEntryView['entryType'], string> = {
  opening: 'Opening balance',
  invoice: 'Invoice',
  invoice_cancel: 'Invoice cancelled',
  receipt: 'Payment received',
  refund: 'Refund paid',
}

/** "₹1,200.00 due" / "₹300.00 advance" / "Settled" for a customer balance. */
export function balanceText(balance: number, format: (n: number) => string): string {
  if (balance > 0) return `${format(balance)} due`
  if (balance < 0) return `${format(-balance)} advance`
  return 'Settled'
}

/** A new id for a submission, so a retry after a network error is recognised by the server and saved once. */
export function newTransactionId(): string {
  return crypto.randomUUID()
}

export type PrintFormat = 'a4' | 'thermal'

const printFormatKey = 'ims.printFormat'

export function savedPrintFormat(): PrintFormat {
  return localStorage.getItem(printFormatKey) === 'a4' ? 'a4' : 'thermal'
}

export function savePrintFormat(format: PrintFormat) {
  localStorage.setItem(printFormatKey, format)
}
