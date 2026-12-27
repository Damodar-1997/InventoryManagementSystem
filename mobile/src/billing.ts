import type { BillingSetup, MessagingStatus, SaleProduct } from '@ims/shared'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from './authContext'
import { api } from './session'

/** Warehouses, payment methods, GST and UPI settings of the billing screen (the same call as the web). */
export function useBillingSetup() {
  const { can } = useAuth()
  return useQuery({
    queryKey: ['sales', 'setup'],
    queryFn: () => api.getJson<BillingSetup>('/api/v1/sales/billing/setup'),
    staleTime: 5 * 60_000,
    enabled: can({ feature: 'SALES', permission: 'sales.invoice.create' }),
  })
}

/** What can be sent to customers (WhatsApp connected, e-mail set up). Null: unknown, so WhatsApp opens on the phone. */
export function useMessaging(): MessagingStatus | null {
  const { can } = useAuth()
  const setup = useBillingSetup()
  const fetched = useQuery({
    queryKey: ['sales', 'messaging'],
    queryFn: () => api.getJson<MessagingStatus>('/api/v1/sales/messaging'),
    enabled: !setup.data?.messaging && can({ feature: 'SALES', permission: 'sales.view' }),
    staleTime: 60_000,
  })
  return setup.data?.messaging ?? fetched.data ?? null
}

/** Products to sell from a warehouse: a search, or a scanned barcode (then matchedBarcode/matchedUnitId are set). */
export function searchSaleProducts(warehouseId: string, q: string): Promise<SaleProduct[]> {
  return api.getJson<SaleProduct[]>(`/api/v1/sales/billing/products?${new URLSearchParams({ q, warehouseId })}`)
}
