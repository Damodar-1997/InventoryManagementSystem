import { amountInWords, type InvoiceView } from '@ims/shared'
import { gstStates } from '@/lib/india'
import { formatMoney } from '../products/queries'
import { formatDate, formatDateTime, formatQty } from '../inventory/queries'
import type { PrintFormat } from './queries'

const stateName = (code: string | null) => (code ? `${gstStates.find((s) => s.code === code)?.name ?? code} (${code})` : '—')
const amount = (n: number) => new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)

/**
 * The printed invoice. Hidden on screen; when the browser prints, only this is printed (index.css), on A4 or an
 * 80 mm thermal roll. Everything comes from the saved invoice: nothing is recomputed.
 */
export function InvoicePrint({ invoice, format }: { invoice: InvoiceView; format: PrintFormat }) {
  return <div className={`invoice-print ${format}`}>{format === 'a4' ? <A4 invoice={invoice} /> : <Thermal invoice={invoice} />}</div>
}

function title(invoice: InvoiceView) {
  return invoice.invoiceType === 'tax_invoice' ? 'Tax Invoice' : 'Bill of Supply'
}

function A4({ invoice }: { invoice: InvoiceView }) {
  const tax = invoice.invoiceType === 'tax_invoice'
  const { seller } = invoice
  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between border-b border-black pb-2">
        <div>
          <div className="text-lg font-bold">{seller.name}</div>
          {seller.address && <div>{seller.address}</div>}
          {seller.phone && <div>Phone: {seller.phone}</div>}
          {seller.gstin && <div>GSTIN: {seller.gstin}</div>}
          <div>State: {stateName(seller.stateCode)}</div>
        </div>
        <div className="text-right">
          <div className="text-lg font-bold uppercase">{title(invoice)}</div>
          {invoice.status === 'cancelled' && <div className="font-bold">CANCELLED</div>}
          <div>No. {invoice.invoiceNo}</div>
          <div>Date: {formatDate(invoice.invoiceDate)}</div>
          <div className="text-xs">Original for recipient</div>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div>
          <div className="font-semibold">Bill to</div>
          <div>{invoice.customerName ?? 'Walk-in customer'}</div>
          {invoice.billingAddress && <div>{invoice.billingAddress}</div>}
          {invoice.customerPhone && <div>Phone: {invoice.customerPhone}</div>}
          {invoice.customerGstin && <div>GSTIN: {invoice.customerGstin}</div>}
        </div>
        {tax && (
          <div className="text-right">
            <div>Place of supply: {stateName(invoice.placeOfSupply)}</div>
            <div>Reverse charge: No</div>
          </div>
        )}
      </div>
      <table className="w-full border-collapse text-[9pt]">
        <thead>
          <tr className="border-y border-black text-left">
            <th className="py-1">#</th>
            <th>Item</th>
            {tax && <th>HSN</th>}
            <th className="text-right">Qty</th>
            <th className="text-right">Rate</th>
            <th className="text-right">Disc.</th>
            {tax && <th className="text-right">Taxable</th>}
            {tax && <th className="text-right">GST</th>}
            <th className="text-right">Amount</th>
          </tr>
        </thead>
        <tbody>
          {invoice.lines.map((line) => (
            <tr key={line.lineNo} className="border-b border-gray-300 align-top">
              <td className="py-1">{line.lineNo}</td>
              <td>
                {line.productName}
                {line.batchNo && <div className="text-[8pt]">Batch {line.batchNo}{line.expiryDate && ` · exp ${formatDate(line.expiryDate)}`}</div>}
              </td>
              {tax && <td>{line.hsnCode ?? ''}</td>}
              <td className="text-right">{formatQty(line.quantity, 3, line.unitCode)}</td>
              <td className="text-right">{amount(line.unitPrice)}</td>
              <td className="text-right">{line.discountAmount + line.invoiceDiscountShare > 0 ? amount(line.discountAmount + line.invoiceDiscountShare) : ''}</td>
              {tax && <td className="text-right">{amount(line.taxableAmount)}</td>}
              {tax && <td className="text-right">{line.gstRate}%</td>}
              <td className="text-right">{amount(line.lineTotal)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex justify-between gap-6">
        <div className="flex-1 space-y-2">
          {tax && (
            <table className="w-full border-collapse text-[8.5pt]">
              <thead>
                <tr className="border-y border-black text-left">
                  <th>GST rate</th>
                  <th className="text-right">Taxable</th>
                  {invoice.isInterstate ? <th className="text-right">IGST</th> : (
                    <>
                      <th className="text-right">CGST</th>
                      <th className="text-right">SGST</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {invoice.taxSummary.map((row) => (
                  <tr key={row.rate}>
                    <td>{row.rate}%</td>
                    <td className="text-right">{amount(row.taxable)}</td>
                    {invoice.isInterstate ? <td className="text-right">{amount(row.igst)}</td> : (
                      <>
                        <td className="text-right">{amount(row.cgst)}</td>
                        <td className="text-right">{amount(row.sgst)}</td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="text-[9pt]">
            <span className="font-semibold">Amount in words:</span> {amountInWords(invoice.grandTotal)}
          </div>
          {!tax && <div className="text-[8pt]">Composition taxable person or unregistered seller: not eligible to collect tax on supplies.</div>}
        </div>
        <Totals invoice={invoice} className="w-64" />
      </div>
      <div className="flex justify-between pt-8 text-[9pt]">
        <div>{invoice.notes}</div>
        <div className="text-center">
          <div className="h-10" />
          <div className="border-t border-black px-6">For {seller.name}</div>
        </div>
      </div>
    </div>
  )
}

function Totals({ invoice, className }: { invoice: InvoiceView; className?: string }) {
  const rows: [string, number][] = [
    ['Subtotal', invoice.subtotal],
    ...(invoice.itemDiscountTotal + invoice.invoiceDiscount > 0 ? ([['Discount', -(invoice.itemDiscountTotal + invoice.invoiceDiscount)]] as [string, number][]) : []),
    ...(invoice.cgstAmount > 0 ? ([['CGST', invoice.cgstAmount], ['SGST', invoice.sgstAmount]] as [string, number][]) : []),
    ...(invoice.igstAmount > 0 ? ([['IGST', invoice.igstAmount]] as [string, number][]) : []),
    ...(invoice.roundOff !== 0 ? ([['Round off', invoice.roundOff]] as [string, number][]) : []),
  ]
  const paid = invoice.payments.filter((p) => !p.released)
  return (
    <div className={className}>
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between">
          <span>{label}</span>
          <span>{amount(value)}</span>
        </div>
      ))}
      <div className="mt-1 flex justify-between border-y border-black py-1 font-bold">
        <span>Total</span>
        <span>{formatMoney(invoice.grandTotal)}</span>
      </div>
      {paid.map((p) => (
        <div key={p.paymentId} className="flex justify-between">
          <span>Paid · {p.method}</span>
          <span>{amount(p.amount)}</span>
        </div>
      ))}
      {invoice.amountDue > 0 && (
        <div className="flex justify-between font-semibold">
          <span>Balance due</span>
          <span>{amount(invoice.amountDue)}</span>
        </div>
      )}
    </div>
  )
}

function Thermal({ invoice }: { invoice: InvoiceView }) {
  const tax = invoice.invoiceType === 'tax_invoice'
  const { seller } = invoice
  return (
    <div className="space-y-1 font-mono">
      <div className="text-center">
        <div className="font-bold">{seller.name}</div>
        {seller.address && <div>{seller.address}</div>}
        {seller.phone && <div>Ph: {seller.phone}</div>}
        {seller.gstin && <div>GSTIN: {seller.gstin}</div>}
        <div className="font-bold uppercase">{title(invoice)}</div>
        {invoice.status === 'cancelled' && <div className="font-bold">CANCELLED</div>}
      </div>
      <div className="border-y border-dashed border-black py-0.5">
        <div className="flex justify-between">
          <span>{invoice.invoiceNo}</span>
          <span>{formatDateTime(invoice.createdAt)}</span>
        </div>
        {invoice.customerName && <div>{invoice.customerName}{invoice.customerPhone && ` · ${invoice.customerPhone}`}</div>}
        {invoice.customerGstin && <div>GSTIN: {invoice.customerGstin}</div>}
      </div>
      {invoice.lines.map((line) => (
        <div key={line.lineNo}>
          <div>{line.productName}</div>
          <div className="flex justify-between">
            <span>
              {formatQty(line.quantity, 3)} {line.unitCode} × {amount(line.unitPrice)}
              {line.discountAmount > 0 && ` −${amount(line.discountAmount)}`}
            </span>
            <span>{amount(line.lineTotal)}</span>
          </div>
        </div>
      ))}
      <div className="border-t border-dashed border-black pt-0.5">
        <Totals invoice={invoice} />
      </div>
      {tax && (
        <div className="border-t border-dashed border-black pt-0.5 text-[7.5pt]">
          {invoice.taxSummary.filter((r) => r.rate > 0).map((row) => (
            <div key={row.rate} className="flex justify-between">
              <span>GST {row.rate}% on {amount(row.taxable)}</span>
              <span>{invoice.isInterstate ? `IGST ${amount(row.igst)}` : `C ${amount(row.cgst)} S ${amount(row.sgst)}`}</span>
            </div>
          ))}
        </div>
      )}
      <div className="pt-1 text-center">Thank you! Visit again.</div>
    </div>
  )
}
