import type { DashboardView, ReportCatalogView, ReportResult, ReportValue, ReportValueType, ReportWho } from '@ims/shared'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { formatMoney } from '../products/queries'
import { formatDate, formatDateTime } from '../inventory/queries'

export const reportKeys = {
  all: ['reports'] as const,
  catalogue: () => ['reports', 'catalogue'] as const,
  run: (code: string, query: string) => ['reports', 'run', code, query] as const,
  dashboard: (who?: ReportWho) => (who ? (['reports', 'dashboard', who] as const) : (['reports', 'dashboard'] as const)),
}

/** The reports this user may open, with the warehouses and categories to filter by. */
export function useReportCatalog() {
  return useQuery({ queryKey: reportKeys.catalogue(), queryFn: () => api.getJson<ReportCatalogView>('/api/v1/reports'), staleTime: 60_000 })
}

/** Runs a report with the filters in `query` (a query string without "?"). */
export function useReport(code: string, query: string, enabled: boolean) {
  return useQuery({
    queryKey: reportKeys.run(code, query),
    queryFn: () => api.getJson<ReportResult>(`/api/v1/reports/${encodeURIComponent(code)}${query ? `?${query}` : ''}`),
    enabled,
    placeholderData: keepPreviousData,
  })
}

/** The dashboard; `who` picks everybody's sales or only the user's own (the server allows Everyone only with reports.all_users). */
export function useDashboard(who: ReportWho = 'all') {
  return useQuery({
    queryKey: reportKeys.dashboard(who),
    queryFn: () => api.getJson<DashboardView>(`/api/v1/dashboard?who=${who}`),
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  })
}

const count = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 })
const quantity = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 })
const percent = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 })

/** A report value as it is shown and printed. */
export function formatReportValue(value: ReportValue | undefined, type: ReportValueType): string {
  if (value === null || value === undefined || value === '') return type === 'text' ? '' : '—'
  if (typeof value === 'string') {
    if (type === 'date') return formatDate(value)
    if (type === 'datetime') return formatDateTime(value)
    return value
  }
  switch (type) {
    case 'money':
      return formatMoney(value)
    case 'percent':
      return `${percent.format(value)}%`
    case 'quantity':
      return quantity.format(value)
    case 'number':
      return count.format(value)
    default:
      return String(value)
  }
}

export const isNumeric = (type: ReportValueType) => type === 'money' || type === 'percent' || type === 'quantity' || type === 'number'

/** Where a linked cell goes: the product's stock card, the customer or the invoice. */
export function linkFor(link: string | null, row: Record<string, ReportValue>): string | null {
  const id = link ? row[`${link}Id`] : null
  if (typeof id !== 'string' || !id) return null
  if (link === 'product') return `/inventory/products/${id}`
  if (link === 'customer') return `/customers/${id}`
  if (link === 'invoice') return `/sales/invoices/${id}`
  return null
}

function iso(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** Quick date ranges: today, this and last month, this financial year (from 1 April). */
export function datePresets(now = new Date()): { label: string; from: string; to: string }[] {
  const year = now.getFullYear()
  const month = now.getMonth()
  const fiscalYear = month >= 3 ? year : year - 1
  return [
    { label: 'Today', from: iso(now), to: iso(now) },
    { label: 'This month', from: iso(new Date(year, month, 1)), to: iso(now) },
    { label: 'Last month', from: iso(new Date(year, month - 1, 1)), to: iso(new Date(year, month, 0)) },
    { label: 'This financial year', from: iso(new Date(fiscalYear, 3, 1)), to: iso(now) },
  ]
}
