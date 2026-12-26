import { ApiError, type AdjustmentStatus, type AdjustmentType, type StockLevel, type StockShortage, type WarehouseView } from '@ims/shared'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

export const inventoryKeys = {
  all: ['inventory'] as const,
  warehouses: ['inventory', 'warehouses'] as const,
  stock: (params: object) => ['inventory', 'stock', params] as const,
  summary: (warehouseId: string) => ['inventory', 'summary', warehouseId] as const,
  product: (id: string, warehouseId = '') => ['inventory', 'product', id, warehouseId] as const,
  card: (id: string, params: object) => ['inventory', 'card', id, params] as const,
  adjustments: (params: object) => ['inventory', 'adjustments', params] as const,
  adjustment: (id: string) => ['inventory', 'adjustment', id] as const,
  countLines: (id: string, params: object) => ['inventory', 'count', id, params] as const,
  expiring: (params: object) => ['inventory', 'expiring', params] as const,
  batches: (productId: string) => ['inventory', 'batches', productId] as const,
  settings: ['inventory', 'settings'] as const,
}

export function useWarehouses() {
  return useQuery({ queryKey: inventoryKeys.warehouses, queryFn: () => api.getJson<WarehouseView[]>('/api/v1/inventory/warehouses'), staleTime: 5 * 60_000 })
}

/** "Main warehouse" with one warehouse; "Main branch · Back store" when there are several branches. */
export function warehouseLabel(warehouse: WarehouseView, all: WarehouseView[]): string {
  return new Set(all.map((w) => w.branchId)).size > 1 ? `${warehouse.branchName} · ${warehouse.name}` : warehouse.name
}

/** A quantity with the unit's decimals, Indian digit grouping: 1,20,000.5 PCS. */
export function formatQty(value: number | null | undefined, decimals = 3, unit?: string): string {
  if (value === null || value === undefined) return '—'
  const formatted = new Intl.NumberFormat('en-IN', { maximumFractionDigits: decimals }).format(value)
  return unit ? `${formatted} ${unit}` : formatted
}

/** Signed quantity for the ledger: +12 or −3. */
export function formatSigned(value: number, decimals = 3): string {
  const formatted = formatQty(Math.abs(value), decimals)
  return value > 0 ? `+${formatted}` : value < 0 ? `−${formatted}` : formatted
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '—'
  const date = value.length === 10 ? new Date(`${value}T00:00:00`) : new Date(value)
  return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}

export function formatDateTime(value: string): string {
  return new Date(value).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

/** Today in the browser's time zone as yyyy-mm-dd. */
export function today(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

export const levelLabels: Record<StockLevel, string> = { ok: 'In stock', low: 'Low', out: 'Out of stock' }
export const levelVariant = { ok: 'success', low: 'warning', out: 'danger' } as const

export const adjustmentTypeLabels: Record<AdjustmentType, string> = {
  opening: 'Opening stock',
  stock_in: 'Stock in',
  stock_out: 'Stock out',
  damage: 'Damage',
  expiry: 'Expired stock',
  correction: 'Correction',
  physical_count: 'Physical count',
}

/** What each type of adjustment is for, shown when choosing one. */
export const adjustmentTypeHints: Record<Exclude<AdjustmentType, 'physical_count'>, string> = {
  opening: 'Stock you already had when you started using the app.',
  stock_in: 'Stock received without a purchase bill, such as a gift or a return from a branch.',
  stock_out: 'Stock used or given away without a sale, such as samples or own use.',
  damage: 'Broken or spoiled stock written off.',
  expiry: 'Expired stock removed from the shelf.',
  correction: 'Fix a mistake: a positive quantity adds stock, a negative one removes it.',
}

/** The permission each type needs; the server checks the same rule. */
export const adjustmentPermission: Record<AdjustmentType, string> = {
  opening: 'inventory.opening_stock',
  stock_in: 'inventory.stock_in',
  stock_out: 'inventory.stock_out',
  damage: 'inventory.adjust',
  expiry: 'inventory.adjust',
  correction: 'inventory.adjust',
  physical_count: 'inventory.count',
}

export const statusLabels: Record<AdjustmentStatus, string> = { draft: 'Open', posted: 'Posted', cancelled: 'Cancelled' }
export const statusVariant = { draft: 'info', posted: 'success', cancelled: 'neutral' } as const

export const movementTypeLabels: Record<string, string> = {
  opening: 'Opening stock',
  stock_in: 'Stock in',
  stock_out: 'Stock out',
  purchase_receipt: 'Purchase',
  purchase_receipt_cancel: 'Purchase cancelled',
  purchase_return: 'Purchase return',
  sale: 'Sale',
  sale_cancel: 'Sale cancelled',
  sales_return: 'Sales return',
  damage: 'Damage',
  expiry_writeoff: 'Expired stock',
  correction: 'Correction',
  physical_count: 'Physical count',
  transfer_out: 'Transfer out',
  transfer_in: 'Transfer in',
  transfer_cancel: 'Transfer cancelled',
}

/** The shortages of a 409 insufficient_stock answer, if that is what the error is. */
export function shortages(error: unknown): StockShortage[] {
  if (!(error instanceof ApiError) || error.problem?.code !== 'insufficient_stock') return []
  const value = error.problem?.shortages
  return Array.isArray(value) ? (value as StockShortage[]) : []
}
