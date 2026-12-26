import type { InvoiceListItem, PagedResult } from '@ims/shared'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { pageSizeFrom, pageWindow } from '@/lib/paging'
import { json, meContext, mockApi, renderApp, signIn } from '@/test/renderApp'

describe('paging helpers', () => {
  it('shows the first, last and nearby pages with gaps', () => {
    expect(pageWindow(1, 1)).toEqual([1])
    expect(pageWindow(1, 5)).toEqual([1, 2, 3, 4, 5])
    expect(pageWindow(1, 12)).toEqual([1, 2, 3, null, 12])
    expect(pageWindow(6, 12)).toEqual([1, null, 4, 5, 6, 7, 8, null, 12])
    // A gap of one page shows that page rather than "…".
    expect(pageWindow(4, 12)).toEqual([1, 2, 3, 4, 5, 6, null, 12])
  })

  it('accepts only the offered page sizes', () => {
    expect(pageSizeFrom('50')).toBe(50)
    expect(pageSizeFrom('1000')).toBe(25)
    expect(pageSizeFrom(null, 50)).toBe(50)
  })
})

describe('rows per page on a list', () => {
  beforeEach(() => signIn())

  const invoice = (n: number): InvoiceListItem => ({
    id: `i-${n}`, invoiceNo: `INV/26-27/${String(n).padStart(4, '0')}`, invoiceDate: '2026-12-26', createdAt: '2026-12-26T10:00:00Z',
    invoiceType: 'tax_invoice', status: 'posted', paymentStatus: 'paid', customerId: null, customerName: null, customerPhone: null,
    lineCount: 1, grandTotal: 200, amountPaid: 200, amountDue: 0,
  })

  it('changes the page size and moves between pages', async () => {
    const asked: URL[] = []
    mockApi({
      'GET /api/v1/me/context': () => json(meContext({ enabledFeatures: ['SALES'], permissions: ['sales.view'] })),
      'GET /api/v1/sales/invoices': ({ url }) => {
        asked.push(url)
        const page = Number(url.searchParams.get('page'))
        const pageSize = Number(url.searchParams.get('pageSize'))
        const items = Array.from({ length: Math.min(pageSize, 230 - (page - 1) * pageSize) }, (_, i) => invoice((page - 1) * pageSize + i + 1))
        return json({ items, page, pageSize, totalCount: 230 } satisfies PagedResult<InvoiceListItem>)
      },
    })
    renderApp('/sales')

    const pager = await screen.findByRole('navigation', { name: 'Pagination' })
    expect(pager).toHaveTextContent('Showing 1–25 of 230 records · page 1 of 10')
    expect(asked.at(-1)!.searchParams.get('pageSize')).toBe('25')

    await userEvent.selectOptions(within(pager).getByRole('combobox', { name: 'Rows per page' }), '100')
    await waitFor(() => expect(screen.getByRole('navigation', { name: 'Pagination' })).toHaveTextContent('Showing 1–100 of 230 records · page 1 of 3'))
    expect(asked.at(-1)!.searchParams.get('pageSize')).toBe('100')

    await userEvent.click(screen.getByRole('button', { name: 'Last page' }))
    await waitFor(() => expect(screen.getByRole('navigation', { name: 'Pagination' })).toHaveTextContent('Showing 201–230 of 230 records · page 3 of 3'))
    expect(screen.getByRole('button', { name: 'Page 3' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled()

    await userEvent.click(screen.getByRole('button', { name: 'Page 2' }))
    await waitFor(() => expect(asked.at(-1)!.searchParams.get('page')).toBe('2'))
    expect(asked.at(-1)!.searchParams.get('pageSize')).toBe('100')
  })

  it('exports the page at the chosen size', async () => {
    const exported: URL[] = []
    mockApi({
      'GET /api/v1/me/context': () => json(meContext({ enabledFeatures: ['PRODUCTS'], permissions: ['products.view', 'products.export'] })),
      'GET /api/v1/products': ({ url }) => json({ items: [], page: 1, pageSize: Number(url.searchParams.get('pageSize')), totalCount: 0 }),
      'GET /api/v1/categories': () => json([]),
      'GET /api/v1/products/export': ({ url }) => {
        exported.push(url)
        return new Response(new Blob(['x']), { headers: { 'content-disposition': 'attachment; filename=products.xlsx' } })
      },
    })
    URL.createObjectURL = () => 'blob:x'
    URL.revokeObjectURL = () => {}
    renderApp('/products?pageSize=50')
    await userEvent.click(await screen.findByRole('button', { name: /^Export$/ }))
    await waitFor(() => expect(exported).toHaveLength(1))
    expect(exported[0]!.searchParams.get('pageSize')).toBe('50')
    expect(exported[0]!.searchParams.get('scope')).toBe('page')
  })
})
