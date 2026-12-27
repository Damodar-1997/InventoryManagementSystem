import type { InvoiceView, PaymentView } from './contracts.ts'
import { formatDate, formatMoney } from './format.ts'

/**
 * UPI payment links (NPCI "upi://pay" deep link) for the QR code on the payment screen. Any UPI app (GPay, PhonePe,
 * Paytm, BHIM, bank apps) that scans the code opens a payment to the business's UPI ID with the amount filled in.
 * The money goes straight to the business's bank; the app is not told whether it was paid, so the cashier checks the
 * payment arrived (phone or soundbox) before saving the bill.
 */
export function upiLink(upiId: string, payeeName: string, amount: number): string {
  const params = [
    ['pa', upiId],
    ['pn', payeeName.trim().slice(0, 50)],
    ['am', amount.toFixed(2)],
    ['cu', 'INR'],
  ]
  return `upi://pay?${params.map(([key, value]) => `${key}=${encodeURIComponent(value!)}`).join('&')}`
}

/**
 * WhatsApp messages to customers, sent through the free click-to-chat link (wa.me): WhatsApp opens on the cashier's
 * phone or computer with the message typed in, and they press Send. No WhatsApp Business API, account or fee (ADR 0009).
 */
export interface MessageOptions {
  /** The business UPI ID, offered when money is due. */
  upiId?: string | null
  /** The business's closing line (Business Settings → Billing). */
  footer?: string | null
}

export const defaultFooter = 'Thank you for shopping with us!'

/** An Indian mobile number as WhatsApp wants it (91 and ten digits), or null when it is not one. */
export function whatsAppNumber(phone: string | null | undefined): string | null {
  const digits = (phone ?? '').replace(/\D/g, '')
  const local = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits.length === 11 && digits.startsWith('0') ? digits.slice(1) : digits
  return /^[6-9]\d{9}$/.test(local) ? `91${local}` : null
}

/** A wa.me link: opens WhatsApp (app or web) with the message ready to send; without a number the user picks the chat. */
export function whatsAppUrl(phone: string | null | undefined, text: string): string {
  return `https://wa.me/${whatsAppNumber(phone) ?? ''}?text=${encodeURIComponent(text)}`
}

function join(lines: (string | null | undefined | false)[]): string {
  return lines.filter((l): l is string => typeof l === 'string').join('\n')
}

function closing(options: MessageOptions): string {
  return options.footer?.trim() || defaultFooter
}

/** The bill: items, total, what is paid and due, and the UPI ID to pay a due amount to. */
export function billMessage(invoice: InvoiceView, options: MessageOptions = {}): string {
  const cancelled = invoice.status === 'cancelled'
  return join([
    `*${invoice.seller.name}*`,
    `Bill ${invoice.invoiceNo} · ${formatDate(invoice.invoiceDate)}`,
    invoice.customerName ? `For ${invoice.customerName}` : null,
    '',
    ...invoice.lines.slice(0, 15).map((l) => `${l.productName} × ${Number(l.quantity)} ${l.unitCode} = ${formatMoney(l.lineTotal)}`),
    invoice.lines.length > 15 && `…and ${invoice.lines.length - 15} more items`,
    '',
    `*Total ${formatMoney(invoice.grandTotal)}*`,
    invoice.amountPaid > 0 && `Paid ${formatMoney(invoice.amountPaid)}`,
    !cancelled && invoice.amountDue > 0 && `*Due ${formatMoney(invoice.amountDue)}*`,
    !cancelled && invoice.amountDue > 0 && options.upiId && `Pay by UPI to ${options.upiId}`,
    cancelled && '_This bill has been cancelled._',
    '',
    closing(options),
  ])
}

export function billWhatsAppLink(invoice: InvoiceView, options: MessageOptions = {}): string {
  return whatsAppUrl(invoice.customerPhone, billMessage(invoice, options))
}

/** A payment receipt: amount, how it was paid, the bills it settled, and what is still due (or kept as advance). */
export function receiptMessage(sellerName: string, customerName: string, payment: PaymentView, balance: number, options: MessageOptions = {}): string {
  return join([
    `*${sellerName}*`,
    `Payment received · receipt ${payment.receiptNo} · ${formatDate(payment.paymentDate)}`,
    `Thank you, ${customerName}. We received *${formatMoney(payment.amount)}* by ${payment.method}${payment.reference ? ` (ref ${payment.reference})` : ''}.`,
    payment.allocations.length > 0 && '',
    ...payment.allocations.map((a) => `${a.invoiceNo}: ${formatMoney(a.amount)}`),
    '',
    balance > 0 ? `Balance due: *${formatMoney(balance)}*` : balance < 0 ? `Advance with us: ${formatMoney(-balance)}` : 'Your account is settled.',
    balance > 0 && options.upiId && `Pay by UPI to ${options.upiId}`,
    '',
    closing(options),
  ])
}

/** A polite reminder of what the customer owes. */
export function dueReminderMessage(sellerName: string, customerName: string, balance: number, options: MessageOptions = {}): string {
  return join([
    `*${sellerName}*`,
    `Dear ${customerName}, this is a friendly reminder that *${formatMoney(balance)}* is due on your account.`,
    options.upiId ? `You can pay by UPI to ${options.upiId}, or at the counter.` : 'You can pay at the counter.',
    'Please ignore this if you have already paid.',
    '',
    closing(options),
  ])
}

/** "919876543210" → "+91 98765 43210". */
export function formatMobile(number: string): string {
  const local = number.startsWith('91') && number.length === 12 ? number.slice(2) : number
  return local.length === 10 ? `+91 ${local.slice(0, 5)} ${local.slice(5)}` : number
}
