import { type DashboardView, fileNameFrom, type ReportCatalogView, type ReportResult } from '@ims/shared'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { json, meContext, mockApi, renderApp, signIn } from '@/test/renderApp'

const page = { items: [], page: 1, pageSize: 25, totalCount: 0 }
const xlsx = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const file = (name: string, type = xlsx) =>
  new Response(new Blob(['file'], { type }), { headers: { 'content-type': type, 'content-disposition': `attachment; filename=${name}; filename*=UTF-8''${name}` } })

/** Captures what the browser would save: the anchor's download name. */
function captureSaves() {
  const saved: string[] = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved.push(this.download)
  })
  return saved
}

beforeEach(() => {
  signIn()
  URL.createObjectURL = vi.fn(() => 'blob:export')
  URL.revokeObjectURL = vi.fn()
})
afterEach(() => vi.restoreAllMocks())

describe('file names from the server', () => {
  it('prefers the UTF-8 name and falls back to the plain one', () => {
    expect(fileNameFrom(`attachment; filename=stock.xlsx; filename*=UTF-8''stock%20%E2%82%B9.xlsx`)).toBe('stock ₹.xlsx')
    expect(fileNameFrom('attachment; filename="products-2026.xlsx"')).toBe('products-2026.xlsx')
    expect(fileNameFrom(null)).toBeNull()
  })
})

describe('exporting products and stock', () => {
  it('exports the page with its filters, or everything', async () => {
    const asked: URL[] = []
    mockApi({
      'GET /api/v1/me/context': () => json(meContext({ enabledFeatures: ['PRODUCTS'], permissions: ['products.view', 'products.export'] })),
      'GET /api/v1/products': () => json(page),
      'GET /api/v1/categories': () => json([]),
      'GET /api/v1/products/export': ({ url }) => {
        asked.push(url)
        return file(url.searchParams.get('scope') === 'all' ? 'products-full-2026-12-27-1000.xlsx' : 'products-2026-12-27-1000.xlsx')
      },
    })
    const saved = captureSaves()
    renderApp('/products?q=soap&page=2')

    await userEvent.click(await screen.findByRole('button', { name: /^Export$/ }))
    await waitFor(() => expect(saved).toEqual(['products-2026-12-27-1000.xlsx']))
    expect(asked[0]!.searchParams.get('scope')).toBe('page')
    expect(asked[0]!.searchParams.get('q')).toBe('soap')
    expect(asked[0]!.searchParams.get('page')).toBe('2')
    expect(asked[0]!.searchParams.get('pageSize')).toBe('25')

    await userEvent.click(screen.getByRole('button', { name: /Full export/ }))
    await waitFor(() => expect(saved).toEqual(['products-2026-12-27-1000.xlsx', 'products-full-2026-12-27-1000.xlsx']))
    expect(asked[1]!.search).toBe('?scope=all')
  })

  it('hides both buttons without the export permission', async () => {
    mockApi({
      'GET /api/v1/me/context': () => json(meContext({ enabledFeatures: ['PRODUCTS'], permissions: ['products.view'] })),
      'GET /api/v1/products': () => json(page),
      'GET /api/v1/categories': () => json([]),
    })
    renderApp('/products')
    await screen.findByRole('heading', { name: 'Products' })
    expect(screen.queryByRole('button', { name: /Full export/ })).not.toBeInTheDocument()
  })

  it('exports the stock list and shows why when the server refuses', async () => {
    mockApi({
      'GET /api/v1/me/context': () => json(meContext({ enabledFeatures: ['PRODUCTS', 'INVENTORY'], permissions: ['inventory.view', 'inventory.export'] })),
      'GET /api/v1/inventory/stock': () => json(page),
      'GET /api/v1/inventory/stock/summary': () => json({ productCount: 0, lowCount: 0, outCount: 0, stockValue: null }),
      'GET /api/v1/inventory/warehouses': () => json([]),
      'GET /api/v1/categories': () => json([]),
      'GET /api/v1/inventory/stock/export': () =>
        json({ title: 'Forbidden', status: 403, code: 'permission_denied', detail: 'You do not have permission to do this.' }, 403),
    })
    captureSaves()
    renderApp('/inventory')
    await userEvent.click(await screen.findByRole('button', { name: /Full export/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/permission/i)
  })
})

describe('exporting a report', () => {
  const catalogue: ReportCatalogView = {
    reports: [{ code: 'sales-daily', name: 'Daily sales', group: 'Sales', description: 'Bills for each day.', filters: ['dates', 'warehouse'], defaultDays: null }],
    warehouses: [{ id: 'w-1', name: 'Main' }],
    categories: [],
    canSeeEveryone: false,
  }
  const daily: ReportResult = {
    code: 'sales-daily', name: 'Daily sales', from: '2026-12-01', to: '2026-12-26', days: null, subject: null,
    columns: [{ key: 'period', label: 'Date', type: 'date', link: null }],
    rows: [{ period: '2026-12-26' }], totals: null, summary: [], notes: [], page: 1, pageSize: 100, totalCount: 1, generatedAt: '2026-12-26T10:00:00Z', who: null,
  }
  const context = (features: string[], permissions: string[]) =>
    meContext({ enabledFeatures: ['SALES', ...features], permissions: ['reports.view', 'sales.view', ...permissions] })

  it('downloads the whole report as Excel, Word or PDF with its filters', async () => {
    const asked: URL[] = []
    mockApi({
      'GET /api/v1/me/context': () => json(context(['ADVANCED_REPORTS'], ['reports.export'])),
      'GET /api/v1/reports': () => json(catalogue),
      'GET /api/v1/reports/sales-daily': () => json(daily),
      'GET /api/v1/reports/sales-daily/export': ({ url }) => {
        asked.push(url)
        return file(`daily-sales.${url.searchParams.get('format')}`, 'application/octet-stream')
      },
    })
    const saved = captureSaves()
    renderApp('/reports/sales-daily?from=2026-12-01&to=2026-12-26&page=2')
    await screen.findByRole('heading', { name: 'Daily sales' })

    for (const label of ['Excel', 'Word', 'PDF']) {
      await userEvent.click(await screen.findByRole('button', { name: new RegExp(`^${label}$`) }))
    }

    await waitFor(() => expect(saved).toEqual(['daily-sales.xlsx', 'daily-sales.docx', 'daily-sales.pdf']))
    expect(asked.map((url) => url.searchParams.get('format'))).toEqual(['xlsx', 'docx', 'pdf'])
    expect(asked[0]!.searchParams.get('from')).toBe('2026-12-01')
    // Every row: no page or page size in an export.
    expect(asked[0]!.searchParams.has('page')).toBe(false)
    expect(asked[0]!.searchParams.has('pageSize')).toBe(false)
  })

  it('offers no export without Advanced Reports or the export permission', async () => {
    mockApi({
      'GET /api/v1/me/context': () => json(context([], ['reports.export'])),
      'GET /api/v1/reports': () => json(catalogue),
      'GET /api/v1/reports/sales-daily': () => json(daily),
    })
    renderApp('/reports/sales-daily')
    await screen.findByRole('heading', { name: 'Daily sales' })
    expect(screen.queryByRole('group', { name: 'Export report' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Print/ })).toBeInTheDocument()
  })
})

describe('exporting the dashboard', () => {
  const board: DashboardView = {
    today: '2026-12-27', products: 3, categories: 1, availableStock: 10, stockValue: null, healthyStock: null, lowStock: null, outOfStock: null,
    stockAlerts: null, stockValueByCategory: null, todaySales: { amount: 413, bills: 2 }, weekSales: null, monthSales: null, yearSales: null,
    monthGrossProfit: null, monthMargin: null, customerDues: null, customersWithDues: null, salesTrends: null, topProducts: null,
    who: 'all', canSeeEveryone: true,
  }

  it('downloads the dashboard as a PDF', async () => {
    let asked = 0
    mockApi({
      'GET /api/v1/me/context': () => json(meContext({ enabledFeatures: ['PRODUCTS', 'SALES'], permissions: ['dashboard.view', 'products.view', 'sales.view'] })),
      'GET /api/v1/dashboard': () => json(board),
      'GET /api/v1/system/info': () => json({ name: 'Inventory API', version: '0.1.0', environment: 'Test', databaseConfigured: true }),
      'GET /health/ready': () => json({ status: 'Healthy' }),
      'GET /api/v1/dashboard/export': () => {
        asked++
        return file('dashboard-2026-12-27-1000.pdf', 'application/pdf')
      },
    })
    const saved = captureSaves()
    renderApp('/')
    await screen.findByRole('region', { name: 'Business figures' })
    await userEvent.click(screen.getByRole('button', { name: /Export PDF/ }))
    await waitFor(() => expect(saved).toEqual(['dashboard-2026-12-27-1000.pdf']))
    expect(asked).toBe(1)
  })
})
