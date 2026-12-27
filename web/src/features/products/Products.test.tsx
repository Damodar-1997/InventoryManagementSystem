import type { CategoryView, ProductDetail, UnitView } from '@ims/shared'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { json, meContext, mockApi, problem, renderApp, signIn } from '@/test/renderApp'
import { barcodeKind, hasValidCheckDigit } from './barcodeImage'
import { categoryPath, categoryTree, parseAmount } from './queries'

const pcs: UnitView = { id: 'unit-pcs', code: 'PCS', name: 'Pieces', decimalPlaces: 0, uqcCode: 'NOS', isSystem: true, isActive: true }
const box: UnitView = { id: 'unit-box', code: 'BOX', name: 'Box', decimalPlaces: 0, uqcCode: 'BOX', isSystem: true, isActive: true }
const grocery: CategoryView = { id: 'cat-1', parentId: null, name: 'Grocery', isActive: true, productCount: 1 }
const rice: CategoryView = { id: 'cat-2', parentId: 'cat-1', name: 'Rice', isActive: true, productCount: 1 }

const product: ProductDetail = {
  id: 'p-1',
  sku: 'RICE-5',
  name: 'Basmati Rice 5 kg',
  description: null,
  categoryId: 'cat-2',
  baseUnitId: 'unit-pcs',
  baseUnitCode: 'PCS',
  purchasePrice: null,
  sellingPrice: 520,
  minSellingPrice: null,
  mrp: 550,
  priceIncludesTax: true,
  gstRate: 5,
  hsnCode: '1006',
  minStockLevel: null,
  maxStockLevel: null,
  trackingMode: 'none',
  trackExpiry: false,
  status: 'active',
  hasImage: false,
  imageId: null,
  priorityOrder: null,
  brand: null,
  model: null,
  units: [],
  barcodes: [{ code: '8901030865275', symbology: 'ean13', unitId: null, isPrimary: true }],
  version: 7,
  createdAt: '2026-12-26T10:00:00Z',
  updatedAt: null,
}

describe('product helpers', () => {
  it('checks GS1 check digits like the server', () => {
    expect(hasValidCheckDigit('4006381333931')).toBe(true)
    expect(hasValidCheckDigit('4006381333932')).toBe(false)
    expect(barcodeKind('8901030865275')).toBe('ean13')
    expect(barcodeKind('96385074')).toBe('ean8')
    expect(barcodeKind('036000291452')).toBe('upca')
    expect(barcodeKind('RICE-5')).toBe('code128')
  })

  it('parses amounts as people type them', () => {
    expect(parseAmount('1,20,000.50')).toBe(120000.5)
    expect(parseAmount('₹ 99')).toBe(99)
    expect(parseAmount('')).toBeNull()
    expect(parseAmount('abc')).toBeNaN()
  })

  it('orders categories with their subcategories', () => {
    const tea: CategoryView = { id: 'cat-3', parentId: null, name: 'Beverages', isActive: true, productCount: 0 }
    expect(categoryTree([rice, grocery, tea]).map((row) => `${row.depth}:${row.category.name}`)).toEqual(['0:Beverages', '0:Grocery', '1:Rice'])
    expect(categoryPath([grocery, rice], 'cat-2')).toBe('Grocery › Rice')
  })
})

describe('product editor', () => {
  beforeEach(() => signIn())

  it('hides the purchase price and keeps barcodes read-only without the permissions, and sends neither', async () => {
    let sent: Record<string, unknown> | undefined
    mockApi({
      'GET /api/v1/me/context': () => json(meContext({ enabledFeatures: ['PRODUCTS', 'BARCODE'], permissions: ['products.view', 'products.manage'] })),
      'GET /api/v1/products/p-1': () => json(product),
      'GET /api/v1/units': () => json([pcs, box]),
      'GET /api/v1/categories': () => json([grocery, rice]),
      'PUT /api/v1/products/p-1': ({ body }) => {
        sent = body as Record<string, unknown>
        return json({ ...product, version: 8 })
      },
    })
    renderApp('/products/p-1')

    expect(await screen.findByDisplayValue('Basmati Rice 5 kg')).toBeInTheDocument()
    expect(screen.queryByLabelText(/purchase price/i)).not.toBeInTheDocument()
    expect(screen.getByDisplayValue('8901030865275')).toBeDisabled()
    expect(screen.queryByRole('button', { name: /generate/i })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(sent).toBeDefined())
    expect(sent).not.toHaveProperty('purchasePrice')
    expect(sent).not.toHaveProperty('barcodes')
    expect(sent).toMatchObject({ version: 7, sellingPrice: 520, gstRate: 5, baseUnitId: 'unit-pcs', categoryId: 'cat-2' })
  })

  it('sends the priority order as a whole number, and checks it first; and brand and model', async () => {
    let sent: Record<string, unknown> | undefined
    mockApi({
      'GET /api/v1/me/context': () => json(meContext({ enabledFeatures: ['PRODUCTS'], permissions: ['products.view', 'products.manage'] })),
      'GET /api/v1/products/p-1': () => json({ ...product, priorityOrder: 4 }),
      'GET /api/v1/units': () => json([pcs, box]),
      'GET /api/v1/categories': () => json([grocery, rice]),
      'PUT /api/v1/products/p-1': ({ body }) => {
        sent = body as Record<string, unknown>
        return json({ ...product, version: 8 })
      },
    })
    renderApp('/products/p-1')

    const priority = await screen.findByLabelText('Priority order')
    expect(priority).toHaveValue('4')
    await userEvent.clear(priority)
    await userEvent.type(priority, '2.5')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText('Priority order must be a whole number from 0 to 99999.')).toBeInTheDocument()
    expect(sent).toBeUndefined()

    await userEvent.clear(priority)
    await userEvent.type(priority, '1')
    await userEvent.type(screen.getByLabelText('Brand'), 'Samsung')
    await userEvent.type(screen.getByLabelText('Model'), 'Galaxy S24')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(sent).toMatchObject({ priorityOrder: 1, brand: 'Samsung', model: 'Galaxy S24' }))
  })

  it('explains a concurrent edit instead of overwriting', async () => {
    mockApi({
      'GET /api/v1/me/context': () => json(meContext({ enabledFeatures: ['PRODUCTS'], permissions: ['products.view', 'products.manage'] })),
      'GET /api/v1/products/p-1': () => json(product),
      'GET /api/v1/units': () => json([pcs]),
      'GET /api/v1/categories': () => json([grocery, rice]),
      'PUT /api/v1/products/p-1': () => problem(409, 'concurrent_edit', 'Someone else changed this product.'),
    })
    renderApp('/products/p-1')
    await userEvent.click(await screen.findByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText(/someone else saved this product/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /reload/i })).toBeInTheDocument()
  })

  it('shows field errors from the server next to the fields', async () => {
    mockApi({
      'GET /api/v1/me/context': () => json(meContext({ enabledFeatures: ['PRODUCTS'], permissions: ['products.view', 'products.manage'] })),
      'GET /api/v1/units': () => json([pcs]),
      'GET /api/v1/categories': () => json([]),
      'POST /api/v1/products': () => problem(400, 'validation_failed', 'Some fields need attention.', { fields: { mrp: 'The selling price cannot be more than the MRP.' } }),
    })
    renderApp('/products/new')
    await userEvent.type(await screen.findByLabelText('Name'), 'Sugar 1 kg')
    await userEvent.type(screen.getByLabelText('Selling price (₹)'), '60')
    await userEvent.type(screen.getByLabelText('MRP (₹)'), '50')
    await userEvent.click(screen.getByRole('button', { name: 'Add product' }))
    expect(await screen.findByText('The selling price cannot be more than the MRP.')).toBeInTheDocument()
    expect(screen.getByLabelText('MRP (₹)')).toHaveAttribute('aria-invalid', 'true')
  })

  it('keeps people without products.manage away from the new product page', async () => {
    mockApi({ 'GET /api/v1/me/context': () => json(meContext({ enabledFeatures: ['PRODUCTS'], permissions: ['products.view'] })) })
    renderApp('/products/new')
    expect(await screen.findByRole('heading', { name: 'You do not have access to this page' })).toBeInTheDocument()
  })
})
