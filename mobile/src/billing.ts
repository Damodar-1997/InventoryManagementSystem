import type { BillingSetup, MessagingStatus, SaleProduct } from '@ims/shared'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from './authContext'
import { isLocalMode } from './localApi'
import { isNetworkError, isOnline } from './offline/network'
import { browseLocalProducts, cachedSetup, saveSetup, searchLocalProducts } from './offline/store'
import { getSyncState } from './offline/sync'
import { api } from './session'

/**
 * Warehouses, payment methods, GST and UPI settings of the billing screen (the same call as the web). Without
 * internet, the copy saved at the last download, so bills can still be made.
 */
export function useBillingSetup() {
  const { can } = useAuth()
  return useQuery({
    queryKey: ['sales', 'setup'],
    queryFn: async () => {
      try {
        const setup = await api.getJson<BillingSetup>('/api/v1/sales/billing/setup')
        // A phone-only shop has no server copy to keep for offline billing.
        if (!isLocalMode()) await saveSetup(setup)
        return setup
      } catch (error) {
        const saved = isNetworkError(error) ? await cachedSetup() : null
        if (saved) return saved
        throw error
      }
    },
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

/**
 * Products to sell from a warehouse: a search, or a scanned barcode (then matchedBarcode/matchedUnitId are set).
 * Offline (or when the server does not answer), from the phone's saved copy.
 */
export async function searchSaleProducts(warehouseId: string, q: string): Promise<SaleProduct[]> {
  const local = getSyncState().products > 0
  if (!isOnline() && local) return searchLocalProducts(warehouseId, q)
  try {
    return await api.getJson<SaleProduct[]>(`/api/v1/sales/billing/products?${new URLSearchParams({ q, warehouseId })}`)
  } catch (error) {
    if (local && isNetworkError(error)) return searchLocalProducts(warehouseId, q)
    throw error
  }
}

/** The tiles of the billing screen: all active products, or one category (the same call as the web counter). */
export async function browseSaleProducts(warehouseId: string, categoryId: string | null): Promise<SaleProduct[]> {
  const local = getSyncState().products > 0
  if (!isOnline() && local) return browseLocalProducts(warehouseId, categoryId)
  const params = new URLSearchParams({ browse: 'true', warehouseId })
  if (categoryId) params.set('categoryId', categoryId)
  try {
    return await api.getJson<SaleProduct[]>(`/api/v1/sales/billing/products?${params}`)
  } catch (error) {
    if (local && isNetworkError(error)) return browseLocalProducts(warehouseId, categoryId)
    throw error
  }
}
