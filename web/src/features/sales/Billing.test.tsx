import type { BillingSetup, CreateInvoiceRequest, InvoiceView, SaleProduct } from '@ims/shared'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { json, meContext, mockApi, problem, renderApp, signIn } from '@/test/renderApp'

const setup: BillingSetup = {
  warehouses: [{ id: 'w-1', name: 'Main warehouse', branchId: 'b-1', branchName: 'Main branch', stateCode: '27', isDefault: true }],
  paymentMethods: [
    { id: 'pm-cash', code: 'CASH', name: 'Cash', methodType: 'cash', requiresReference: false },
    { id: 'pm-upi', code: 'UPI', name: 'UPI', methodType: 'upi', requiresReference: false },
  ],
  settings: { roundOff: true, discountLimitPercent: 10, allowPriceEdit: false },
  chargeTax: true,
  invoiceType: 'tax_invoice',
  sellerStateCode: '27',
  canOverridePrice: false,
  canDiscountAboveLimit: false,
  canManageCustomers: false,
  categories: [{ id: 'c-soap', name: 'Soaps', productCount: 1 }, { id: 'c-tea', name: 'Tea', productCount: 1 }],
}

const soap: SaleProduct = {
  id: 'p-1',
  sku: 'SOAP-1',
  name: 'Bath Soap',
  hsnCode: '3401',
  gstRate: 18,
  priceIncludesTax: true,
  trackingMode: 'none',
  available: 40,
  units: [{ unitId: 'unit-pcs', code: 'PCS', decimals: 0, factor: 1, price: 30, minPrice: null, mrp: 35, isDefault: true }],
  batches: [],
  matchedBarcode: null,
  matchedUnitId: null,
  categoryId: null,
  imageId: 'img-1',
}

const invoice: InvoiceView = {
  id: 'inv-1',
  invoiceNo: 'INV/26-27/0001',
  invoiceType: 'tax_invoice',
  invoiceDate: '2026-12-26',
  createdAt: '2026-12-26T10:00:00Z',
  createdByName: 'Asha Patel',
  status: 'posted',
  paymentStatus: 'paid',
  seller: { name: 'Sharma Stores Pvt Ltd', gstin: '27AAPFU0939F1ZV', pan: null, stateCode: '27', address: 'Pune', phone: null, branchName: 'Main branch' },
  warehouseId: 'w-1',
  customerId: null,
  customerName: null,
  customerPhone: null,
  customerGstin: null,
  billingAddress: null,
  placeOfSupply: '27',
  isInterstate: false,
  lines: [
    {
      lineNo: 1,
      productId: 'p-1',
      productName: 'Bath Soap',
      hsnCode: '3401',
      batchNo: null,
      expiryDate: null,
      unitCode: 'PCS',
      quantity: 2,
      mrp: 35,
      unitPrice: 30,
      priceOverridden: false,
      discountPercent: 0,
      discountAmount: 0,
      invoiceDiscountShare: 0,
      taxableAmount: 50.84,
      gstRate: 18,
      cgstAmount: 4.58,
      sgstAmount: 4.58,
      igstAmount: 0,
      lineTotal: 60,
    },
  ],
  taxSummary: [{ rate: 18, taxable: 50.84, cgst: 4.58, sgst: 4.58, igst: 0 }],
  subtotal: 60,
  itemDiscountTotal: 0,
  invoiceDiscount: 0,
  taxableAmount: 50.84,
  cgstAmount: 4.58,
  sgstAmount: 4.58,
  igstAmount: 0,
  roundOff: 0,
  grandTotal: 60,
  amountPaid: 60,
  amountDue: 0,
  payments: [{ paymentId: 'pay-1', receiptNo: 'RCT/26-27/0001', method: 'Cash', amount: 60, reference: null, at: '2026-12-26T10:00:00Z', released: false }],
  notes: null,
  cancelledAt: null,
  cancelReason: null,
  canCancel: true,
}

const tea: SaleProduct = { ...soap, id: 'p-2', sku: 'TEA-1', name: 'Assam Tea 250 g', gstRate: 5, available: 0, imageId: null, units: [{ ...soap.units[0]!, price: 120, mrp: null }] }

const cashier = (permissions = ['sales.invoice.create']) =>
  meContext({ enabledFeatures: ['PRODUCTS', 'INVENTORY', 'SALES', 'CUSTOMERS', 'GST'], permissions })

// A 1×1 PNG, served as the product picture.
const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))

type Params = Record<string, string>

function counterApi(post: (body: CreateInvoiceRequest) => Response = () => json(invoice, 201), billingSetup: BillingSetup = setup) {
  const productRequests: Params[] = []
  const posted: CreateInvoiceRequest[] = []
  mockApi({
    'GET /api/v1/me/context': () => json(cashier()),
    'GET /api/v1/sales/billing/setup': () => json(billingSetup),
    'GET /api/v1/sales/billing/products': ({ url }) => {
      const params = Object.fromEntries(url.searchParams) as Params
      productRequests.push(params)
      if (params.q) return json([soap, tea].filter((p) => p.name.toLowerCase().includes(params.q!.toLowerCase())))
      if (params.categoryId === 'c-tea') return json([tea])
      if (params.categoryId === 'c-soap') return json([soap])
      return json([tea, soap])
    },
    'GET /api/v1/products/p-1/image': () => new Response(png, { headers: { 'content-type': 'image/png' } }),
    'POST /api/v1/sales/invoices': ({ body }) => {
      posted.push(body as CreateInvoiceRequest)
      return post(body as CreateInvoiceRequest)
    },
  })
  return { productRequests, posted }
}

describe('billing counter', () => {
  beforeEach(() => {
    signIn()
    vi.spyOn(window, 'print').mockImplementation(() => {})
  })
  afterEach(() => vi.restoreAllMocks())

  it('shows products as tiles with pictures and category tabs, with the quantity set under each tile', async () => {
    const { productRequests } = counterApi()
    renderApp('/billing')

    const soapTile = await screen.findByRole('group', { name: 'Bath Soap, ₹30.00 per PCS' })
    // The uploaded picture is shown; a product without one shows its initials.
    await waitFor(() => expect(soapTile.querySelector('img')).toHaveAttribute('src', expect.stringMatching(/^data:image\//)))
    const teaTile = screen.getByRole('group', { name: /^Assam Tea 250 g/ })
    expect(within(teaTile).getByText('AT')).toBeInTheDocument()
    expect(within(teaTile).getByText('Out of stock')).toBeInTheDocument()
    expect(productRequests[0]).toMatchObject({ browse: 'true', warehouseId: 'w-1' })

    await userEvent.click(screen.getByRole('button', { name: /^Tea/ }))
    await waitFor(() => expect(screen.queryByRole('group', { name: /^Bath Soap/ })).not.toBeInTheDocument())
    expect(productRequests.at(-1)).toMatchObject({ browse: 'true', categoryId: 'c-tea' })
    expect(screen.getByRole('button', { name: /^Tea/ })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByRole('button', { name: /^All/ }))

    // Tapping the tile itself adds nothing; Add puts one in the order and turns into − quantity +.
    await userEvent.click(within(await screen.findByRole('group', { name: /^Bath Soap/ })).getByText('Bath Soap'))
    expect(screen.queryByLabelText('Quantity of Bath Soap')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Add Bath Soap' }))
    const quantity = screen.getByLabelText('Quantity of Bath Soap')
    expect(quantity).toHaveValue('1')
    await userEvent.click(screen.getByRole('button', { name: 'One more Bath Soap' }))
    await userEvent.click(screen.getByRole('button', { name: 'One more Bath Soap' }))
    expect(quantity).toHaveValue('3')
    await userEvent.click(screen.getByRole('button', { name: 'One less Bath Soap' }))
    expect(quantity).toHaveValue('2')
    await userEvent.clear(quantity)
    await userEvent.type(quantity, '4')
    expect(screen.getByLabelText('Quantity of Bath Soap')).toHaveValue('4')

    // The order on the right shows the quantity but has no quantity buttons.
    const order = screen.getByRole('complementary', { name: 'Order' })
    expect(within(order).getByText(/4 × ₹30\.00 \/ PCS/)).toBeInTheDocument()
    expect(within(order).queryByRole('button', { name: /One (more|less)/ })).not.toBeInTheDocument()
    expect(within(order).getByRole('button', { name: /Pay ₹120\.00/ })).toBeInTheDocument()

    // Down to zero takes it out of the order, and the tile shows Add again.
    await userEvent.clear(screen.getByLabelText('Quantity of Bath Soap'))
    await userEvent.type(screen.getByLabelText('Quantity of Bath Soap'), '1')
    await userEvent.click(screen.getByRole('button', { name: 'One less Bath Soap' }))
    expect(screen.getByRole('button', { name: 'Add Bath Soap' })).toBeInTheDocument()
    expect(within(order).getByText(/Press Add on a product/)).toBeInTheDocument()
  })

  it('bills from the keyboard, gives change from the notes given, retries with the same request id and prints', async () => {
    const { posted } = counterApi(() => (posted.length === 1 ? problem(503, 'unavailable', 'The server is busy. Try again.') : json(invoice, 201)))
    renderApp('/billing')

    const search = await screen.findByLabelText('Search or scan a product (F2)')
    await userEvent.type(search, 'soap')
    await screen.findByText('Results for “soap”')
    await userEvent.keyboard('{Enter}')
    expect(await screen.findByLabelText('Quantity of Bath Soap')).toHaveValue('1')
    expect(search).toHaveValue('')
    // "+" in the empty search box adds one to the selected line.
    await userEvent.keyboard('+')
    expect(screen.getByLabelText('Quantity of Bath Soap')).toHaveValue('2')
    // 2 × ₹30 including 18% GST, split as CGST and SGST inside the state.
    expect(screen.getByText(/CGST .*4\.58 · SGST .*4\.58 on taxable .*50\.84/)).toBeInTheDocument()

    await userEvent.keyboard('{F8}')
    const payment = await screen.findByRole('dialog', { name: 'Payment' })
    expect(within(payment).getByLabelText('Cash given')).toHaveValue('60')
    await userEvent.click(within(payment).getByRole('button', { name: '₹100' }))
    expect(within(payment).getByText('Change to return').nextSibling).toHaveTextContent('40.00')

    await userEvent.keyboard('{F12}')
    expect(await within(payment).findByText('The server is busy. Try again.')).toBeInTheDocument()
    expect(window.print).not.toHaveBeenCalled()
    await userEvent.keyboard('{F12}')

    const dialog = await screen.findByRole('dialog', { name: 'Saved INV/26-27/0001' })
    expect(within(dialog).getByText(/40\.00/)).toBeInTheDocument()
    await waitFor(() => expect(window.print).toHaveBeenCalledTimes(1))
    expect(posted).toHaveLength(2)
    expect(posted[1]!.clientTransactionId).toBe(posted[0]!.clientTransactionId)
    expect(posted[1]).toMatchObject({
      warehouseId: 'w-1',
      customerId: null,
      lines: [{ productId: 'p-1', unitId: 'unit-pcs', quantity: 2, unitPrice: null }],
      // Only the bill amount is recorded as cash; the change goes back to the customer.
      payments: [{ paymentMethodId: 'pm-cash', amount: 60, reference: null }],
    })
    // The print copy is on the page for the printer.
    expect(document.querySelector('.invoice-print')).toHaveTextContent('INV/26-27/0001')

    // The next bill starts empty.
    await userEvent.click(within(dialog).getByRole('button', { name: /new bill/i }))
    expect(screen.queryByLabelText('Quantity of Bath Soap')).not.toBeInTheDocument()
  })

  it('saves a walk-in cash bill straight away with F12', async () => {
    const { posted } = counterApi()
    renderApp('/billing')
    await userEvent.click(await screen.findByRole('button', { name: 'Add Bath Soap' }))
    await userEvent.keyboard('{F12}')
    await screen.findByRole('dialog', { name: 'Saved INV/26-27/0001' })
    expect(posted[0]!.payments).toEqual([{ paymentMethodId: 'pm-cash', amount: 30 }])
  })

  it('will not save a walk-in bill that is not paid in full', async () => {
    counterApi()
    renderApp('/billing')

    await userEvent.click(await screen.findByRole('button', { name: 'Add Bath Soap' }))
    await userEvent.click(screen.getByRole('button', { name: /^Pay/ }))
    const payment = await screen.findByRole('dialog', { name: 'Payment' })
    await userEvent.clear(within(payment).getByLabelText('Cash given'))
    await userEvent.type(within(payment).getByLabelText('UPI'), '20')
    expect(within(payment).getByText(/add your UPI ID in Business Settings/)).toBeInTheDocument()
    expect(within(payment).queryByTestId('upi-qr')).not.toBeInTheDocument()
    expect(within(payment).getByText(/Collect .*10\.00 more, or choose a customer/)).toBeInTheDocument()
    expect(within(payment).getByRole('button', { name: /save & print/i })).toBeDisabled()
    // Prices are fixed for a cashier without the price permission.
    expect(screen.queryByLabelText('Price of Bath Soap')).not.toBeInTheDocument()
  })

  it('shows a UPI QR code for the amount paid by UPI', async () => {
    counterApi(undefined, { ...setup, settings: { ...setup.settings, upiId: 'ravi@okhdfcbank', upiPayeeName: null } })
    renderApp('/billing')

    await userEvent.click(await screen.findByRole('button', { name: 'Add Bath Soap' }))
    await userEvent.click(screen.getByRole('button', { name: /^Pay/ }))
    const payment = await screen.findByRole('dialog', { name: 'Payment' })
    expect(within(payment).queryByTestId('upi-qr')).not.toBeInTheDocument()
    await userEvent.clear(within(payment).getByLabelText('Cash given'))
    await userEvent.click(within(payment).getByRole('button', { name: 'Rest' }))

    const qr = within(payment).getByTestId('upi-qr')
    expect(qr).toHaveAttribute('data-link', 'upi://pay?pa=ravi%40okhdfcbank&pn=Sharma%20Stores&am=30.00&cu=INR')
    expect(await within(qr).findByRole('img', { name: 'UPI QR code to pay ₹30.00 to ravi@okhdfcbank' })).toHaveAttribute('src', expect.stringMatching(/^data:image\/svg\+xml/))
    expect(within(qr).getByText(/Check the payment has arrived/)).toBeInTheDocument()

    // The code follows the amount: part cash, part UPI.
    await userEvent.clear(within(payment).getByLabelText('UPI'))
    await userEvent.type(within(payment).getByLabelText('UPI'), '12.5')
    expect(within(payment).getByTestId('upi-qr')).toHaveAttribute('data-link', expect.stringContaining('am=12.50'))
  })

  it('keeps people who cannot bill away', async () => {
    mockApi({ 'GET /api/v1/me/context': () => json(cashier(['sales.view'])) })
    renderApp('/billing')
    expect(await screen.findByRole('heading', { name: 'You do not have access to this page' })).toBeInTheDocument()
  })
})
