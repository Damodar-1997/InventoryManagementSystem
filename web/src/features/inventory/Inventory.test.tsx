import type { AdjustmentLineView, AdjustmentView, CountLinesPage, PagedResult, ProductDetail, StockRow, WarehouseView } from '@ims/shared'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { json, meContext, mockApi, problem, renderApp, signIn } from '@/test/renderApp'
import { formatQty, formatSigned } from './queries'

const warehouse: WarehouseView = { id: 'w-1', code: 'MAIN', name: 'Main warehouse', branchId: 'b-1', branchName: 'Main branch', isDefault: true }

const page = <T,>(items: T[]): PagedResult<T> => ({ items, page: 1, pageSize: 25, totalCount: items.length })

const row = (overrides: Partial<StockRow>): StockRow => ({
  productId: 'p-1',
  sku: 'SOAP-1',
  name: 'Bath Soap',
  categoryName: null,
  unitCode: 'PCS',
  unitDecimals: 0,
  productStatus: 'active',
  trackingMode: 'none',
  onHand: 40,
  reserved: 0,
  available: 40,
  minStockLevel: 10,
  level: 'ok',
  averageCost: null,
  stockValue: null,
  imageId: null,
  categoryId: null,
  ...overrides,
})

const soap: ProductDetail = {
  id: 'p-1',
  sku: 'SOAP-1',
  name: 'Bath Soap',
  description: null,
  categoryId: null,
  baseUnitId: 'unit-pcs',
  baseUnitCode: 'PCS',
  purchasePrice: 20,
  sellingPrice: 30,
  minSellingPrice: null,
  mrp: 35,
  priceIncludesTax: true,
  gstRate: 18,
  hsnCode: null,
  minStockLevel: 10,
  maxStockLevel: null,
  trackingMode: 'none',
  trackExpiry: false,
  status: 'active',
  hasImage: false,
  imageId: null,
  priorityOrder: null,
  brand: null,
  model: null,
  units: [{ unitId: 'unit-box', unitCode: 'BOX', conversionFactor: 12, sellingPrice: null, isDefaultSale: false, isDefaultPurchase: false }],
  barcodes: [],
  version: 1,
  createdAt: '2026-12-26T10:00:00Z',
  updatedAt: null,
}

const inventoryUser = (permissions: string[], features: string[] = []) =>
  meContext({ enabledFeatures: ['PRODUCTS', 'INVENTORY', ...features], permissions: ['products.view', 'inventory.view', ...permissions] })

describe('inventory helpers', () => {
  it('formats quantities with Indian grouping and signs', () => {
    expect(formatQty(120000.5, 3, 'PCS')).toBe('1,20,000.5 PCS')
    expect(formatSigned(-3)).toBe('−3')
    expect(formatSigned(12)).toBe('+12')
  })
})

describe('stock list', () => {
  beforeEach(() => signIn())

  it('shows levels, hides costs without the permission, and filters by level', async () => {
    const levels: string[] = []
    mockApi({
      'GET /api/v1/me/context': () => json(inventoryUser([])),
      'GET /api/v1/inventory/warehouses': () => json([warehouse]),
      'GET /api/v1/categories': () => json([]),
      'GET /api/v1/inventory/stock/summary': () => json({ productCount: 2, lowCount: 1, outCount: 0, stockValue: null }),
      'GET /api/v1/inventory/stock': ({ url }) => {
        levels.push(url.searchParams.get('level') ?? '')
        return json(page([row({}), row({ productId: 'p-2', sku: 'TEA-1', name: 'Tea 250 g', onHand: 3, available: 3, level: 'low' })]))
      },
    })
    renderApp('/inventory')

    expect(await screen.findByRole('link', { name: 'Tea 250 g' })).toBeInTheDocument()
    expect(screen.getByText('Low')).toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Value' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /record stock/i })).not.toBeInTheDocument()
    // Only one warehouse: no warehouse filter.
    expect(screen.queryByLabelText('Warehouse')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /low stock/i }))
    await waitFor(() => expect(levels).toContain('low'))
  })

  it('keeps people without inventory.view away', async () => {
    mockApi({ 'GET /api/v1/me/context': () => json(meContext({ enabledFeatures: ['PRODUCTS', 'INVENTORY'], permissions: ['products.view'] })) })
    renderApp('/inventory')
    expect(await screen.findByRole('heading', { name: 'You do not have access to this page' })).toBeInTheDocument()
  })
})

describe('recording stock', () => {
  beforeEach(() => signIn())

  const handlers = (post: (body: unknown) => Response) => ({
    'GET /api/v1/me/context': () => json(inventoryUser(['inventory.opening_stock', 'inventory.stock_out', 'products.cost.view'])),
    'GET /api/v1/inventory/warehouses': () => json([warehouse]),
    'GET /api/v1/products/lookup': () =>
      json([{ id: 'p-1', sku: 'SOAP-1', name: 'Bath Soap', baseUnitCode: 'PCS', sellingPrice: 30, mrp: 35, gstRate: 18, primaryBarcode: null, matchedBarcode: null, matchedUnitId: null, imageId: null }]),
    'GET /api/v1/products/p-1': () => json(soap),
    'GET /api/v1/categories': () => json([]),
    'GET /api/v1/inventory/stock': () => json(page([row({})])),
    'POST /api/v1/inventory/adjustments': ({ body }: { body: unknown }) => post(body),
  })

  it('posts opening stock in a pack unit with one request id, and offers only allowed types', async () => {
    const bodies: Record<string, unknown>[] = []
    mockApi(
      handlers((body) => {
        bodies.push(body as Record<string, unknown>)
        return problem(503, 'unavailable', 'Try again.')
      }),
    )
    renderApp('/inventory/adjustments/new')

    const type = await screen.findByLabelText('Type')
    expect([...(type as HTMLSelectElement).options].map((o) => o.value)).toEqual(['opening', 'stock_out'])
    await userEvent.type(screen.getByLabelText('Add a product'), 'soap')
    await userEvent.click(await screen.findByRole('button', { name: 'Add Bath Soap to the list' }))
    await userEvent.type(await screen.findByLabelText('Quantity of Bath Soap'), '2')
    await userEvent.selectOptions(screen.getByLabelText('Unit of Bath Soap'), 'unit-box')
    expect(screen.getByText('= 24 PCS')).toBeInTheDocument()
    await userEvent.clear(screen.getByLabelText('Cost of Bath Soap'))
    await userEvent.type(screen.getByLabelText('Cost of Bath Soap'), '240')

    const post = screen.getByRole('button', { name: 'Post opening stock' })
    await userEvent.click(post)
    expect(await screen.findByText('Try again.')).toBeInTheDocument()
    await userEvent.click(post)
    await waitFor(() => expect(bodies).toHaveLength(2))

    expect(bodies[0]).toMatchObject({ type: 'opening', warehouseId: 'w-1', lines: [{ productId: 'p-1', unitId: 'unit-box', quantity: 2, unitCost: 240 }] })
    // A retry sends the same request id, so the server posts the document once.
    expect(bodies[1]!.requestId).toBe(bodies[0]!.requestId)
  })

  it('shows products as pictures and adds one with + Add, not by tapping the picture', async () => {
    mockApi({
      ...handlers(() => json({})),
      'GET /api/v1/categories': () => json([]),
      'GET /api/v1/inventory/stock': () => json(page([row({ onHand: 40 }), row({ productId: 'p-2', sku: 'TEA-1', name: 'Green Tea', unitCode: 'PKT', onHand: 0 })])),
    })
    renderApp('/inventory/adjustments/new')

    const grid = await screen.findByRole('region', { name: 'Products by picture' })
    const soapTile = await within(grid).findByRole('group', { name: 'Bath Soap, 40 PCS in stock' })
    expect(within(grid).getByRole('group', { name: 'Green Tea, 0 PKT in stock' })).toHaveTextContent('GT')
    expect(screen.queryByLabelText('Quantity of Bath Soap')).not.toBeInTheDocument()

    await userEvent.click(within(soapTile).getByRole('button', { name: 'Add Bath Soap to the list' }))
    expect(await screen.findByLabelText('Quantity of Bath Soap')).toBeInTheDocument()
    // Added once: the tile now says so instead of offering a second line.
    expect(within(soapTile).getByText('On the list')).toBeInTheDocument()
    expect(within(soapTile).queryByRole('button', { name: /add/i })).not.toBeInTheDocument()
  })

  it('starts with Stock in when the user may record it', async () => {
    mockApi({
      ...handlers(() => json({})),
      'GET /api/v1/me/context': () => json(inventoryUser(['inventory.opening_stock', 'inventory.stock_in', 'inventory.stock_out'])),
    })
    renderApp('/inventory/adjustments/new')
    expect(await screen.findByLabelText('Type')).toHaveValue('stock_in')
    expect(screen.getByRole('button', { name: 'Post stock in' })).toBeInTheDocument()
  })

  it('shows the first six pictures, and the matching pictures while searching', async () => {
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))
    const asked: URLSearchParams[] = []
    const products = Array.from({ length: 6 }, (_, i) => row({ productId: `p-${i + 1}`, sku: `SKU-${i + 1}`, name: i === 0 ? 'Bath Soap' : `Product ${i + 1}`, imageId: i === 0 ? 'img-1' : null }))
    mockApi({
      ...handlers(() => json({})),
      'GET /api/v1/products/lookup': () => json([]),
      'GET /api/v1/inventory/stock': ({ url }) => {
        asked.push(url.searchParams)
        const q = url.searchParams.get('q')
        return json(q ? { ...page([row({ productId: 'p-9', sku: 'TEA-1', name: 'Green Tea', unitCode: 'PKT', imageId: null })]), totalCount: 1 } : page(products))
      },
      'GET /api/v1/products/p-1': () => json({ ...soap, hasImage: true, imageId: 'img-1' }),
      'GET /api/v1/products/p-1/image': () => new Response(png, { headers: { 'content-type': 'image/png' } }),
    })
    renderApp('/inventory/adjustments/new')

    const grid = await screen.findByRole('region', { name: 'Products by picture' })
    const soapTile = await within(grid).findByRole('group', { name: /^Bath Soap,/ })
    expect(within(grid).getAllByRole('group', { name: /in stock$/ })).toHaveLength(6)
    // Only six are asked for, in priority order, active products only; and there is no "show more".
    expect(asked[0]!.get('pageSize')).toBe('6')
    expect(asked[0]!.get('sort')).toBe('priority')
    expect(asked[0]!.get('activeOnly')).toBe('true')
    expect(within(grid).queryByRole('button', { name: /show more/i })).not.toBeInTheDocument()
    await waitFor(() => expect(soapTile.querySelector('img')).not.toBeNull())

    // Typing a search changes the pictures to the matches (no list drops down).
    await userEvent.type(screen.getByLabelText('Add a product'), 'tea')
    const tea = await within(grid).findByRole('group', { name: /^Green Tea,/ })
    expect(asked.at(-1)!.get('q')).toBe('tea')
    expect(within(grid).queryByRole('group', { name: /^Bath Soap,/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    // Without a picture, the product's initials show instead.
    expect(tea).toHaveTextContent('GT')

    // Clearing the search brings the first six back; adding one puts its picture on the line.
    await userEvent.clear(screen.getByLabelText('Add a product'))
    await userEvent.click(await within(grid).findByRole('button', { name: 'Add Bath Soap to the list' }))
    const quantity = await screen.findByLabelText('Quantity of Bath Soap')
    await waitFor(() => expect(quantity.closest('tr')!.querySelector('img')).not.toBeNull())
  })

  it('explains a shortage with the product and the stock available', async () => {
    mockApi(
      handlers(() =>
        problem(409, 'insufficient_stock', 'Not enough stock.', { shortages: [{ productId: 'p-1', warehouseId: 'w-1', batchId: null, available: 3, requested: 5 }] }),
      ),
    )
    renderApp('/inventory/adjustments/new?type=stock_out&product=p-1')

    await userEvent.type(await screen.findByLabelText('Quantity of Bath Soap'), '5')
    expect(screen.queryByLabelText('Cost of Bath Soap')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Post stock out' }))
    expect(await screen.findByText(/Bath Soap: 3 available, 5 asked for/)).toBeInTheDocument()
  })
})

describe('stock count', () => {
  beforeEach(() => signIn())

  it('saves a counted quantity when the field is left and shows the difference', async () => {
    const count: AdjustmentView = {
      id: 'c-1',
      adjustmentNo: 'ADJ/26-27/0003',
      type: 'physical_count',
      status: 'draft',
      adjustmentDate: '2026-12-26',
      warehouseId: 'w-1',
      warehouseName: 'Main warehouse',
      categoryId: null,
      categoryName: null,
      reason: null,
      postedAt: null,
      postedByName: null,
      cancelledAt: null,
      cancelledByName: null,
      cancelReason: null,
      lineCount: 1,
      totalValue: null,
      createdAt: '2026-12-26T10:00:00Z',
      createdByName: 'Asha Patel',
      lines: [],
    }
    const line: AdjustmentLineView = {
      id: 'l-1',
      lineNo: 1,
      productId: 'p-1',
      sku: 'SOAP-1',
      productName: 'Bath Soap',
      baseUnitCode: 'PCS',
      unitDecimals: 0,
      batchId: null,
      batchNo: null,
      expiryDate: null,
      enteredUnitCode: null,
      enteredQuantity: null,
      quantity: 0,
      unitCost: null,
      lineValue: null,
      systemQty: 10,
      countedQty: null,
      variance: null,
    }
    const sheet: CountLinesPage = { progress: { lines: 1, counted: 0, withVariance: 0 }, lines: page([line]) }
    let saved: unknown
    mockApi({
      'GET /api/v1/me/context': () => json(inventoryUser(['inventory.count'])),
      'GET /api/v1/inventory/adjustments/c-1': () => json(count),
      'GET /api/v1/inventory/counts/c-1/lines': () => json(sheet),
      'PUT /api/v1/inventory/counts/c-1/lines': ({ body }) => {
        saved = body
        return json({ lines: 1, counted: 1, withVariance: 1 })
      },
    })
    renderApp('/inventory/counts/c-1')

    const input = await screen.findByLabelText('Counted Bath Soap')
    await userEvent.type(input, '8')
    expect(screen.getByText('−2')).toBeInTheDocument()
    await userEvent.tab()
    await waitFor(() => expect(saved).toEqual({ entries: [{ productId: 'p-1', batchId: null, countedQty: 8 }] }))
    expect(await screen.findByText(/differ from the book quantity/)).toHaveTextContent('Counted 1 of 1 lines · 1 differ')
  })
})
