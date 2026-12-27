import type { CustomerListItem, DashboardView, PagedResult, ReportCatalogView, ReportResult } from '@ims/shared'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { json, meContext, mockApi, renderApp, signIn } from '@/test/renderApp'
import { datePresets, formatReportValue } from './queries'

const catalogue: ReportCatalogView = {
  reports: [
    { code: 'sales-daily', name: 'Daily sales', group: 'Sales', description: 'Bills, tax and takings for each day.', filters: ['dates', 'warehouse', 'who'], defaultDays: null },
    { code: 'customer-ledger', name: 'Customer ledger', group: 'Customers', description: "A customer's account.", filters: ['customer', 'dates'], defaultDays: null },
    { code: 'low-stock', name: 'Low stock', group: 'Stock', description: 'Products at or below their minimum.', filters: ['warehouse', 'category', 'search'], defaultDays: null },
  ],
  warehouses: [{ id: 'w-1', name: 'Main branch · Main warehouse' }],
  categories: [],
  canSeeEveryone: true,
}

const daily: ReportResult = {
  code: 'sales-daily',
  name: 'Daily sales',
  from: '2026-12-01',
  to: '2026-12-26',
  days: null,
  subject: null,
  columns: [
    { key: 'period', label: 'Date', type: 'date', link: null },
    { key: 'bills', label: 'Bills', type: 'number', link: null },
    { key: 'total', label: 'Bill total', type: 'money', link: null },
  ],
  rows: [{ period: '2026-12-26', bills: 2, total: 413 }],
  totals: { period: 'Total', bills: 2, total: 413 },
  summary: [{ label: 'Bill total', value: 413, type: 'money' }],
  notes: ['Cancelled bills are left out of the amounts; their count is shown.'],
  page: 1,
  pageSize: 100,
  totalCount: 1,
  generatedAt: '2026-12-26T10:00:00Z',
  who: 'all',
}

const reporter = (permissions: string[] = []) =>
  meContext({ enabledFeatures: ['PRODUCTS', 'INVENTORY', 'SALES', 'CUSTOMERS'], permissions: ['dashboard.view', 'reports.view', 'sales.view', 'customers.view', ...permissions] })

describe('report helpers', () => {
  it('formats values by type', () => {
    expect(formatReportValue(123456.5, 'money')).toBe('₹1,23,456.50')
    expect(formatReportValue(22.5, 'percent')).toBe('22.5%')
    expect(formatReportValue(1.25, 'quantity')).toBe('1.25')
    expect(formatReportValue(null, 'money')).toBe('—')
    expect(formatReportValue(null, 'text')).toBe('')
  })

  it('offers financial-year presets from 1 April', () => {
    const presets = datePresets(new Date(2027, 1, 10))
    expect(presets.find((p) => p.label === 'This financial year')).toEqual({ label: 'This financial year', from: '2026-04-01', to: '2027-02-10' })
    expect(presets.find((p) => p.label === 'Last month')).toEqual({ label: 'Last month', from: '2027-01-01', to: '2027-01-31' })
  })
})

describe('reports', () => {
  beforeEach(() => signIn())

  it('lists the reports by group and shows one with figures, totals and print', async () => {
    const asked: URL[] = []
    mockApi({
      'GET /api/v1/me/context': () => json(reporter()),
      'GET /api/v1/reports': () => json(catalogue),
      'GET /api/v1/reports/sales-daily': ({ url }) => {
        asked.push(url)
        return json(daily)
      },
    })
    const print = vi.spyOn(window, 'print').mockImplementation(() => {})
    renderApp('/reports')

    const sales = await screen.findByRole('region', { name: 'Sales' })
    await userEvent.click(within(sales).getByRole('link', { name: /Daily sales/ }))

    const table = await screen.findByRole('table', { name: 'Daily sales' })
    expect(within(table).getAllByText('₹413.00')).toHaveLength(2)
    expect(within(table).getByText('Total')).toBeInTheDocument()
    expect(within(screen.getByRole('list', { name: 'Summary' })).getByText('₹413.00')).toBeInTheDocument()
    expect(screen.getByText(/Cancelled bills are left out/)).toBeInTheDocument()
    expect(screen.getByLabelText('From')).toHaveValue('2026-12-01')

    await userEvent.click(screen.getByRole('button', { name: 'Today' }))
    await waitFor(() => expect(asked.at(-1)?.searchParams.get('from')).toBe(datePresets()[0]!.from))
    expect(asked.at(-1)?.searchParams.get('to')).toBe(datePresets()[0]!.to)

    await userEvent.click(screen.getByRole('button', { name: 'Print' }))
    expect(print).toHaveBeenCalled()
    print.mockRestore()
  })

  it('switches between everyone and only my own sales', async () => {
    const asked: URL[] = []
    mockApi({
      'GET /api/v1/me/context': () => json(reporter()),
      'GET /api/v1/reports': () => json(catalogue),
      'GET /api/v1/reports/sales-daily': ({ url }) => {
        asked.push(url)
        return json(url.searchParams.get('who') === 'mine' ? { ...daily, who: 'mine', notes: ['Only the bills and receipts you made yourself.'] } : daily)
      },
    })
    renderApp('/reports/sales-daily')

    const whose = await screen.findByRole('radiogroup', { name: 'Whose sales' })
    expect(within(whose).getByRole('radio', { name: 'Everyone' })).toHaveAttribute('aria-checked', 'true')
    await waitFor(() => expect(asked.length).toBeGreaterThan(0))
    expect(asked.at(-1)?.searchParams.has('who')).toBe(false)

    await userEvent.click(within(whose).getByRole('radio', { name: 'Only mine' }))
    await waitFor(() => expect(asked.at(-1)?.searchParams.get('who')).toBe('mine'))
    expect(await screen.findByText('Only the bills and receipts you made yourself.')).toBeInTheDocument()
    expect(within(whose).getByRole('radio', { name: 'Only mine' })).toHaveAttribute('aria-checked', 'true')
  })

  it('tells a user who may see only their own sales', async () => {
    const asked: URL[] = []
    mockApi({
      'GET /api/v1/me/context': () => json(reporter()),
      'GET /api/v1/reports': () => json({ ...catalogue, canSeeEveryone: false }),
      'GET /api/v1/reports/sales-daily': ({ url }) => {
        asked.push(url)
        return json({ ...daily, who: 'mine' })
      },
    })
    renderApp('/reports/sales-daily?who=all')

    expect(await screen.findByText('Your own sales only')).toBeInTheDocument()
    expect(screen.queryByRole('radiogroup', { name: 'Whose sales' })).not.toBeInTheDocument()
    await waitFor(() => expect(asked.length).toBeGreaterThan(0))
    expect(asked.at(-1)?.searchParams.has('who')).toBe(false)
  })

  it('asks for a customer before showing a ledger', async () => {
    const asha: CustomerListItem = {
      id: 'c-1',
      code: null,
      name: 'Asha Traders',
      phone: '9876543210',
      gstin: null,
      customerType: 'retail',
      creditLimit: null,
      balance: 177,
      isActive: true,
    }
    const ledger: ReportResult = {
      ...daily,
      code: 'customer-ledger',
      name: 'Customer ledger',
      subject: 'Asha Traders · 9876543210',
      columns: [
        { key: 'type', label: 'Entry', type: 'text', link: null },
        { key: 'reference', label: 'Reference', type: 'text', link: 'invoice' },
        { key: 'debit', label: 'Debit (owed)', type: 'money', link: null },
      ],
      rows: [{ type: 'Bill', reference: 'INV/26-27/000001', invoiceId: 'i-1', debit: 177 }],
      totals: null,
      summary: [{ label: 'Closing balance', value: 177, type: 'money' }],
    }
    const ledgerCalls: URL[] = []
    mockApi({
      'GET /api/v1/me/context': () => json(reporter()),
      'GET /api/v1/reports': () => json(catalogue),
      'GET /api/v1/customers': () => json({ items: [asha], page: 1, pageSize: 8, totalCount: 1 } satisfies PagedResult<CustomerListItem>),
      'GET /api/v1/reports/customer-ledger': ({ url }) => {
        ledgerCalls.push(url)
        return json(ledger)
      },
    })
    renderApp('/reports/customer-ledger')

    expect(await screen.findByText('Choose a customer to see their ledger.')).toBeInTheDocument()
    expect(ledgerCalls).toHaveLength(0)
    await userEvent.type(screen.getByLabelText('Customer'), 'asha')
    await userEvent.click(await screen.findByRole('button', { name: /Asha Traders/ }))

    expect(await screen.findByRole('link', { name: 'INV/26-27/000001' })).toHaveAttribute('href', '/sales/invoices/i-1')
    expect(ledgerCalls[0]?.searchParams.get('customerId')).toBe('c-1')
    expect(screen.getAllByText('Asha Traders · 9876543210')).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Choose another customer' })).toBeInTheDocument()
  })

  it('says so when a report is not available to the user', async () => {
    mockApi({
      'GET /api/v1/me/context': () => json(reporter()),
      'GET /api/v1/reports': () => json(catalogue),
    })
    renderApp('/reports/inventory-valuation')
    expect(await screen.findByText('This report is not available to you.')).toBeInTheDocument()
  })
})

describe('dashboard', () => {
  beforeEach(() => signIn())

  const board: DashboardView = {
    today: '2026-12-26',
    products: 3,
    categories: 2,
    availableStock: null,
    stockValue: null,
    healthyStock: 2,
    lowStock: 1,
    outOfStock: 0,
    stockAlerts: [{ productId: 'p-2', name: 'Tea', sku: 'TEA-1', unitCode: 'PKT', available: 2, minStock: 5, level: 'low' }],
    stockValueByCategory: null,
    todaySales: { amount: 413, bills: 2 },
    weekSales: { amount: 413, bills: 2 },
    monthSales: { amount: 413, bills: 2 },
    yearSales: { amount: 900, bills: 5 },
    monthGrossProfit: null,
    monthMargin: null,
    customerDues: 177,
    customersWithDues: 1,
    salesTrends: {
      daily: [
        { start: '2026-12-25', label: '25 Dec', amount: 0, bills: 0 },
        { start: '2026-12-26', label: '26 Dec', amount: 413, bills: 2 },
      ],
      weekly: [{ start: '2026-12-21', label: '21 Dec', amount: 413, bills: 2 }],
      monthly: [
        { start: '2026-11-01', label: 'Nov', amount: 487, bills: 3 },
        { start: '2026-12-01', label: 'Dec', amount: 413, bills: 2 },
      ],
    },
    topProducts: [{ productId: 'p-1', name: 'Soap', sku: 'SOAP-1', category: 'Bath', quantity: 3, unitCode: 'PCS', sellingPrice: 118, amount: 354, available: 7, level: 'ok' }],
    who: 'all',
    canSeeEveryone: true,
  }

  it('shows only the cards the server sends, linked to their reports', async () => {
    mockApi({
      'GET /api/v1/me/context': () => json(reporter()),
      'GET /api/v1/dashboard': () => json(board),
      'GET /api/v1/system/info': () => json({ name: 'Inventory API', version: '0.1.0', environment: 'Test', databaseConfigured: true }),
      'GET /health/ready': () => json({ status: 'Healthy' }),
    })
    renderApp('/')

    const figures = await screen.findByRole('region', { name: 'Business figures' })
    expect(within(figures).getByRole('link', { name: "Today's sales: ₹413.00" })).toHaveAttribute('href', '/reports/sales-daily')
    expect(within(figures).getByRole('link', { name: 'Pending customer payments: ₹177.00' })).toHaveAttribute('href', '/reports/customer-outstanding')
    expect(within(figures).queryByText('Stock value')).not.toBeInTheDocument()
    expect(within(figures).queryByText('Gross profit this month')).not.toBeInTheDocument()
    expect(within(figures).getByRole('link', { name: 'This financial year: ₹900.00' })).toHaveAttribute('href', '/reports/sales-yearly')
    expect(screen.getByRole('listitem', { name: /26 Dec 2026: ₹413.00, 2 bills/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Soap' })).toHaveAttribute('href', '/inventory/products/p-1')
    expect(screen.getByText('In stock (7)')).toBeInTheDocument()
    expect(within(screen.getByRole('list', { name: 'Stock alerts' })).getByText('Low stock (2 PKT · Min: 5)')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Monthly' }))
    expect(screen.getByRole('button', { name: 'Monthly' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('listitem', { name: 'Nov: ₹487.00, 3 bills' })).toBeInTheDocument()
  })

  it("shows everybody's sales or only mine", async () => {
    const asked: (string | null)[] = []
    mockApi({
      'GET /api/v1/me/context': () => json(reporter()),
      'GET /api/v1/dashboard': ({ url }) => {
        asked.push(url.searchParams.get('who'))
        return json(url.searchParams.get('who') === 'mine' ? { ...board, who: 'mine', todaySales: { amount: 118, bills: 1 } } : board)
      },
      'GET /api/v1/system/info': () => json({ name: 'Inventory API', version: '0.1.0', environment: 'Test', databaseConfigured: true }),
      'GET /health/ready': () => json({ status: 'Healthy' }),
    })
    renderApp('/')

    const figures = await screen.findByRole('region', { name: 'Business figures' })
    expect(within(figures).getByRole('link', { name: "Today's sales: ₹413.00" })).toBeInTheDocument()
    expect(screen.getByText(/sales of all users/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('radio', { name: 'Only mine' }))
    expect(await within(figures).findByRole('link', { name: "Today's sales: ₹118.00" })).toBeInTheDocument()
    expect(asked).toEqual(['all', 'mine'])
    expect(screen.getByText(/sales are your own bills/)).toBeInTheDocument()
  })

  it('offers no switch to a user who may see only their own sales', async () => {
    mockApi({
      'GET /api/v1/me/context': () => json(reporter()),
      'GET /api/v1/dashboard': () => json({ ...board, who: 'mine', canSeeEveryone: false }),
      'GET /api/v1/system/info': () => json({ name: 'Inventory API', version: '0.1.0', environment: 'Test', databaseConfigured: true }),
      'GET /health/ready': () => json({ status: 'Healthy' }),
    })
    renderApp('/')

    expect(await screen.findByText('Your own sales only')).toBeInTheDocument()
    expect(screen.queryByRole('radiogroup', { name: 'Whose sales' })).not.toBeInTheDocument()
  })
})
