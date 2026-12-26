import type { BillingSetup, CustomerType, InvoiceStatus, LedgerEntryView, PaymentKind, PaymentStatus, SalesSettings } from '@ims/shared'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

export const salesKeys = {
  all: ['sales'] as const,
  setup: ['sales', 'setup'] as const,
  settings: ['sales', 'settings'] as const,
  products: (q: string, warehouseId: string) => ['sales', 'products', warehouseId, q] as const,
  browse: (categoryId: string, warehouseId: string) => ['sales', 'browse', warehouseId, categoryId] as const,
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

/**
 * A product's picture for a billing tile, shrunk to a small thumbnail so a screen of tiles stays light. Pictures are
 * served only with the user's token, so they are fetched as blobs. The key holds the picture id, so a new picture is
 * fetched and an unchanged one is reused; it sits outside ['sales'] so saving a bill does not fetch them again.
 */
export function useProductThumbnail(productId: string, imageId: string | null, enabled: boolean) {
  const image = useQuery({
    queryKey: ['product-thumbnail', productId, imageId] as const,
    queryFn: async () => thumbnail(await api.getBlob(`/api/v1/products/${productId}/image`)),
    enabled: enabled && !!imageId,
    staleTime: Infinity,
    gcTime: 60 * 60_000,
    retry: false,
  })
  return imageId ? image.data : undefined
}

async function thumbnail(blob: Blob, size = 320): Promise<string> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob)
      const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      bitmap.close()
      return canvas.toDataURL('image/webp', 0.85)
    } catch {
      // Fall back to the picture as it is.
    }
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error ?? new Error('The picture could not be read.'))
    reader.readAsDataURL(blob)
  })
}
