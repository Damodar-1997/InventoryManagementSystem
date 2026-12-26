import type { InvoiceView, PaymentView } from '@ims/shared'
import { describe, expect, it } from 'vitest'
import { billMessage, billWhatsAppLink, defaultFooter, dueReminderMessage, receiptMessage, whatsAppNumber, whatsAppUrl } from './share'

const invoice = {
  id: 'i-1',
  invoiceNo: 'INV/2026-27/0007',
  invoiceDate: '2026-12-26',
  status: 'posted',
  seller: { name: 'Sharma Stores' },
  customerName: 'Ravi Kumar',
  customerPhone: '098765 43210',
  lines: [{ productName: 'Tea 250g', quantity: 2, unitCode: 'PCS', lineTotal: 240 }],
  grandTotal: 240,
  amountPaid: 100,
  amountDue: 140,
} as unknown as InvoiceView

const payment = {
  id: 'p-1',
  receiptNo: 'RCT/2026-27/0003',
  paymentKind: 'receipt',
  paymentDate: '2026-12-26',
  method: 'UPI',
  amount: 100,
  unallocated: 0,
  reference: '4321',
  allocations: [{ invoiceId: 'i-1', invoiceNo: 'INV/2026-27/0007', amount: 100, released: false }],
} as unknown as PaymentView

const upi = { upiId: 'sharma@okhdfcbank' }

describe('WhatsApp messages', () => {
  it('turns Indian mobile numbers into 91 and ten digits, and rejects the rest', () => {
    expect(whatsAppNumber('98765 43210')).toBe('919876543210')
    expect(whatsAppNumber('+91-98765-43210')).toBe('919876543210')
    expect(whatsAppNumber('098765 43210')).toBe('919876543210')
    expect(whatsAppNumber('022 2345 6789')).toBeNull()
    expect(whatsAppNumber(null)).toBeNull()
  })

  it('writes the bill: items, total, paid, due and where to pay the due amount', () => {
    const text = billMessage(invoice, upi)
    expect(text).toContain('*Sharma Stores*')
    expect(text).toContain('Bill INV/2026-27/0007')
    expect(text).toContain('Tea 250g × 2 PCS')
    expect(text).toMatch(/\*Total ₹240\.00\*/)
    expect(text).toMatch(/\*Due ₹140\.00\*/)
    expect(text).toContain('Pay by UPI to sharma@okhdfcbank')
    expect(text.endsWith(defaultFooter)).toBe(true)
    expect(billMessage({ ...invoice, amountDue: 0 }, upi)).not.toContain('UPI')
    expect(billMessage({ ...invoice, status: 'cancelled' }, upi)).not.toContain('Due')
  })

  it("ends with the business's own closing line when it has one", () => {
    expect(billMessage(invoice, { footer: 'Visit again! Open 9 to 9.' }).endsWith('Visit again! Open 9 to 9.')).toBe(true)
  })

  it('writes the payment receipt with the bills it settled and the balance left', () => {
    const text = receiptMessage('Sharma Stores', 'Ravi Kumar', payment, 40, upi)
    expect(text).toContain('receipt RCT/2026-27/0003')
    expect(text).toMatch(/received \*₹100\.00\* by UPI \(ref 4321\)/)
    expect(text).toContain('INV/2026-27/0007: ₹100.00')
    expect(text).toMatch(/Balance due: \*₹40\.00\*/)
    expect(receiptMessage('Sharma Stores', 'Ravi Kumar', payment, 0)).toContain('Your account is settled.')
    expect(receiptMessage('Sharma Stores', 'Ravi Kumar', payment, -25)).toContain('Advance with us: ₹25.00')
  })

  it('writes a polite due reminder', () => {
    const text = dueReminderMessage('Sharma Stores', 'Ravi Kumar', 1250, upi)
    expect(text).toMatch(/Dear Ravi Kumar, .*\*₹1,250\.00\* is due/)
    expect(text).toContain('pay by UPI to sharma@okhdfcbank')
  })

  it('opens the customer chat when the number is a mobile, else lets the user choose', () => {
    expect(billWhatsAppLink(invoice)).toMatch(/^https:\/\/wa\.me\/919876543210\?text=/)
    expect(whatsAppUrl(null, 'hi')).toBe('https://wa.me/?text=hi')
  })
})
