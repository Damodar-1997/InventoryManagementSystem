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

const cashier = (permissions = ['sales.invoice.create']) =>
  meContext({ enabledFeatures: ['PRODUCTS', 'INVENTORY', 'SALES', 'CUSTOMERS', 'GST'], permissions })

describe('billing counter', () => {
  beforeEach(() => {
    signIn()
    vi.spyOn(window, 'print').mockImplementation(() => {})
  })
  afterEach(() => vi.restoreAllMocks())

  it('bills from the keyboard, gives change, retries with the same request id and prints', async () => {
    const posted: CreateInvoiceRequest[] = []
    mockApi({
      'GET /api/v1/me/context': () => json(cashier()),
      'GET /api/v1/sales/billing/setup': () => json(setup),
      'GET /api/v1/sales/billing/products': () => json([soap]),
      'POST /api/v1/sales/invoices': ({ body }) => {
        posted.push(body as CreateInvoiceRequest)
        return posted.length === 1 ? problem(503, 'unavailable', 'The server is busy. Try again.') : json(invoice, 201)
      },
    })
    renderApp('/billing')

    const search = await screen.findByLabelText('Search or scan a product (F2)')
    await userEvent.type(search, 'soap')
    await screen.findByRole('option', { name: /bath soap/i })
    await userEvent.keyboard('{Enter}')
    expect(await screen.findByLabelText('Quantity of Bath Soap')).toHaveValue('1')
    // "+" in the empty search box adds one to the selected line.
    await userEvent.keyboard('+')
    expect(screen.getByLabelText('Quantity of Bath Soap')).toHaveValue('2')
    // 2 × ₹30 including 18% GST, split as CGST and SGST inside the state.
    expect(screen.getByText(/CGST .*4\.58 · SGST .*4\.58 on taxable .*50\.84/)).toBeInTheDocument()

    await userEvent.type(screen.getByLabelText('Cash given'), '100')
    expect(screen.getByText('Change to return').nextSibling).toHaveTextContent('40.00')

    await userEvent.keyboard('{F12}')
    expect(await screen.findByText('The server is busy. Try again.')).toBeInTheDocument()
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

    // The next bill starts empty with a new request id.
    await userEvent.click(within(dialog).getByRole('button', { name: /new bill/i }))
    expect(screen.queryByLabelText('Quantity of Bath Soap')).not.toBeInTheDocument()
  })

  it('will not save a walk-in bill that is not paid in full', async () => {
    mockApi({
      'GET /api/v1/me/context': () => json(cashier()),
      'GET /api/v1/sales/billing/setup': () => json(setup),
      'GET /api/v1/sales/billing/products': () => json([soap]),
    })
    renderApp('/billing')

    await userEvent.type(await screen.findByLabelText('Search or scan a product (F2)'), 'soap')
    await screen.findByRole('option', { name: /bath soap/i })
    await userEvent.keyboard('{Enter}')
    await userEvent.type(await screen.findByLabelText('UPI amount'), '20')
    expect(screen.getByText(/Collect .*10\.00 more, or choose a customer/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /save & print/i })).toBeDisabled()
    // Prices are fixed for a cashier without the price permission.
    expect(screen.queryByLabelText('Price of Bath Soap')).not.toBeInTheDocument()
  })

  it('keeps people who cannot bill away', async () => {
    mockApi({ 'GET /api/v1/me/context': () => json(cashier(['sales.view'])) })
    renderApp('/billing')
    expect(await screen.findByRole('heading', { name: 'You do not have access to this page' })).toBeInTheDocument()
  })
})
