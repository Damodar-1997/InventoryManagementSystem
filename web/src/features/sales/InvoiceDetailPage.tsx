import type { InvoiceView, PaymentMethodView } from '@ims/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Ban, IndianRupee, Printer } from 'lucide-react'
import { type FormEvent, type ReactNode, useState } from 'react'
import { flushSync } from 'react-dom'
import { Link, useParams } from 'react-router'
import { PageHeader, QueryState } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { buttonVariants } from '@/components/ui/button-variants'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { Checkbox, Field, Select, Textarea } from '@/components/ui/form'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { useCan } from '@/lib/access'
import { api, errorMessage } from '@/lib/api'
import { gstStates } from '@/lib/india'
import { fieldErrors, formatMoney } from '../products/queries'
import { formatDate, formatDateTime, formatQty, inventoryKeys } from '../inventory/queries'
import { CollectPaymentDialog } from './CollectPaymentDialog'
import { InvoicePrint } from './InvoicePrint'
import { InvoiceMessages, ShareBillButtons } from './ShareBill'
import { customerKeys, invoiceStatusLabels, type PrintFormat, paymentStatusLabels, paymentStatusVariant, salesKeys, useBillingSetup } from './queries'
import { SalesNav } from './InvoicesPage'

export function InvoiceDetailPage() {
  const { invoiceId = '' } = useParams()
  const invoice = useQuery({ queryKey: salesKeys.invoice(invoiceId), queryFn: () => api.getJson<InvoiceView>(`/api/v1/sales/invoices/${invoiceId}`) })
  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <QueryState query={invoice}>{(data) => <Detail invoice={data} />}</QueryState>
    </div>
  )
}

function Detail({ invoice }: { invoice: InvoiceView }) {
  const { can } = useCan()
  const [cancelling, setCancelling] = useState(false)
  const [collecting, setCollecting] = useState(false)
  const [printing, setPrinting] = useState<{ invoice: InvoiceView; format: PrintFormat } | null>(null)
  const tax = invoice.invoiceType === 'tax_invoice'
  const canCollect = invoice.status === 'posted' && invoice.amountDue > 0 && !!invoice.customerId && can({ feature: 'CUSTOMERS', permission: 'sales.payment.collect' })

  // Printing again goes through the reprint endpoint, so it needs sales.invoice.reprint and is audited.
  const reprint = useMutation({
    mutationFn: async (format: PrintFormat) => ({ invoice: await api.getJson<InvoiceView>(`/api/v1/sales/invoices/${invoice.id}/print`), format }),
    onSuccess: (job) => {
      flushSync(() => setPrinting(job))
      window.print()
    },
  })
  const print = (format: PrintFormat) => reprint.mutate(format)

  return (
    <>
      <PageHeader
        title={`${tax ? 'Tax invoice' : 'Bill of supply'} ${invoice.invoiceNo}`}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {invoice.status === 'cancelled' ? (
              <Badge variant="danger">{invoiceStatusLabels.cancelled}</Badge>
            ) : (
              <Badge variant={paymentStatusVariant[invoice.paymentStatus]}>{paymentStatusLabels[invoice.paymentStatus]}</Badge>
            )}
            {formatDateTime(invoice.createdAt)} · {invoice.seller.branchName}
            {invoice.createdByName && ` · by ${invoice.createdByName}`}
          </span>
        }
        actions={
          <>
            <Link to="/sales" className={buttonVariants({ variant: 'outline' })}>
              <ArrowLeft aria-hidden /> Back
            </Link>
            {can({ permission: 'sales.invoice.reprint' }) && (
              <>
                <Button variant="outline" onClick={() => print('thermal')} disabled={reprint.isPending}>
                  <Printer aria-hidden /> Receipt
                </Button>
                <Button variant="outline" onClick={() => print('a4')} disabled={reprint.isPending}>
                  <Printer aria-hidden /> A4
                </Button>
              </>
            )}
            <ShareBillButtons invoice={invoice} />
            {canCollect && (
              <Button onClick={() => setCollecting(true)}>
                <IndianRupee aria-hidden /> Receive payment
              </Button>
            )}
            {invoice.canCancel && (
              <Button variant="outline" onClick={() => setCancelling(true)}>
                <Ban aria-hidden /> Cancel invoice
              </Button>
            )}
          </>
        }
      />
      <SalesNav />
      {reprint.error && <Alert variant="error">{errorMessage(reprint.error)}</Alert>}
      {invoice.status === 'cancelled' && (
        <Alert>
          Cancelled {invoice.cancelledAt && formatDateTime(invoice.cancelledAt)}: {invoice.cancelReason}. The stock came back and the payments became customer credit or were refunded. The invoice keeps its number.
        </Alert>
      )}
      <Card>
        <CardContent className="grid gap-3 pt-6 text-sm sm:grid-cols-4">
          <Info label="Customer">
            {invoice.customerId ? (
              <Link to={`/customers/${invoice.customerId}`} className="text-primary hover:underline">
                {invoice.customerName}
              </Link>
            ) : (
              (invoice.customerName ?? 'Walk-in customer')
            )}
            {invoice.customerPhone && <div className="text-muted-foreground">{invoice.customerPhone}</div>}
            {invoice.customerGstin && <div className="font-mono text-xs">{invoice.customerGstin}</div>}
          </Info>
          <Info label="Date">{formatDate(invoice.invoiceDate)}</Info>
          {tax && <Info label="Place of supply">{gstStates.find((s) => s.code === invoice.placeOfSupply)?.name ?? invoice.placeOfSupply}{invoice.isInterstate && ' (IGST)'}</Info>}
          <Info label="Total">
            <span className="text-lg font-semibold">{formatMoney(invoice.grandTotal)}</span>
            {invoice.status === 'posted' && invoice.amountDue > 0 && <div className="text-danger">{formatMoney(invoice.amountDue)} due</div>}
          </Info>
        </CardContent>
      </Card>
      <Table>
        <THead>
          <tr>
            <TH>#</TH>
            <TH>Item</TH>
            <TH className="text-right">Qty</TH>
            <TH className="text-right">Rate</TH>
            <TH className="text-right">Discount</TH>
            {tax && <TH className="text-right">Taxable</TH>}
            {tax && <TH className="text-right">GST</TH>}
            <TH className="text-right">Amount</TH>
          </tr>
        </THead>
        <TBody>
          {invoice.lines.map((line) => (
            <TR key={line.lineNo}>
              <TD className="text-muted-foreground">{line.lineNo}</TD>
              <TD>
                {line.productName}
                <div className="text-xs text-muted-foreground">
                  {line.hsnCode && `HSN ${line.hsnCode}`}
                  {line.batchNo && ` · Batch ${line.batchNo}`}
                  {line.priceOverridden && ' · price changed'}
                </div>
              </TD>
              <TD className="text-right tabular-nums">{formatQty(line.quantity, 3, line.unitCode)}</TD>
              <TD className="text-right tabular-nums">{formatMoney(line.unitPrice)}</TD>
              <TD className="text-right tabular-nums">{line.discountAmount + line.invoiceDiscountShare > 0 ? formatMoney(line.discountAmount + line.invoiceDiscountShare) : '—'}</TD>
              {tax && <TD className="text-right tabular-nums">{formatMoney(line.taxableAmount)}</TD>}
              {tax && (
                <TD className="text-right text-xs tabular-nums">
                  {line.gstRate}%<div className="text-muted-foreground">{formatMoney(line.cgstAmount + line.sgstAmount + line.igstAmount)}</div>
                </TD>
              )}
              <TD className="text-right font-medium tabular-nums">{formatMoney(line.lineTotal)}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardContent className="space-y-1 pt-6 text-sm">
            <div className="mb-2 font-medium">Payments</div>
            {invoice.payments.length === 0 && <p className="text-muted-foreground">Nothing received.</p>}
            {invoice.payments.map((p) => (
              <div key={`${p.paymentId}-${p.at}`} className={`flex justify-between ${p.released ? 'text-muted-foreground line-through' : ''}`}>
                <span>
                  <span className="font-mono">{p.receiptNo}</span> · {p.method}
                  {p.reference && ` · ${p.reference}`}
                </span>
                <span className="tabular-nums">{formatMoney(p.amount)}</span>
              </div>
            ))}
            <div className="pt-3">
              <InvoiceMessages invoiceId={invoice.id} />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="space-y-1 pt-6 text-sm">
            <Line label="Subtotal" value={invoice.subtotal} />
            {invoice.itemDiscountTotal + invoice.invoiceDiscount > 0 && <Line label="Discounts" value={-(invoice.itemDiscountTotal + invoice.invoiceDiscount)} />}
            {tax && <Line label="Taxable value" value={invoice.taxableAmount} />}
            {invoice.cgstAmount > 0 && <Line label="CGST" value={invoice.cgstAmount} />}
            {invoice.sgstAmount > 0 && <Line label="SGST" value={invoice.sgstAmount} />}
            {invoice.igstAmount > 0 && <Line label="IGST" value={invoice.igstAmount} />}
            {invoice.roundOff !== 0 && <Line label="Round off" value={invoice.roundOff} />}
            <div className="flex justify-between border-t pt-1 font-semibold">
              <span>Total</span>
              <span className="tabular-nums">{formatMoney(invoice.grandTotal)}</span>
            </div>
            <Line label="Paid" value={invoice.amountPaid} />
          </CardContent>
        </Card>
      </div>
      {invoice.notes && <p className="text-sm text-muted-foreground">Notes: {invoice.notes}</p>}
      {cancelling && <CancelDialog invoice={invoice} onClose={() => setCancelling(false)} />}
      {collecting && invoice.customerId && (
        <CollectPaymentDialog customerId={invoice.customerId} customerName={invoice.customerName ?? ''} customerPhone={invoice.customerPhone} invoiceId={invoice.id} suggested={invoice.amountDue} onClose={() => setCollecting(false)} />
      )}
      {printing && <InvoicePrint invoice={printing.invoice} format={printing.format} />}
    </>
  )
}

function Info({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div className="text-muted-foreground">{label}</div>
      <div>{children}</div>
    </div>
  )
}

function Line({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex justify-between">
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular-nums">{formatMoney(value)}</span>
    </div>
  )
}

function CancelDialog({ invoice, onClose }: { invoice: InvoiceView; onClose: () => void }) {
  const queryClient = useQueryClient()
  const setup = useBillingSetup()
  const walkIn = !invoice.customerId
  const [refund, setRefund] = useState(walkIn)
  const cancel = useMutation({
    mutationFn: (body: { reason: string; refund: boolean; refundMethodId: string | null }) => api.send<InvoiceView>('POST', `/api/v1/sales/invoices/${invoice.id}/cancel`, body),
    onSuccess: (updated) => {
      queryClient.setQueryData(salesKeys.invoice(invoice.id), updated)
      void queryClient.invalidateQueries({ queryKey: salesKeys.all })
      void queryClient.invalidateQueries({ queryKey: inventoryKeys.all })
      void queryClient.invalidateQueries({ queryKey: customerKeys.all })
      onClose()
    },
  })
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    cancel.mutate({ reason: String(form.get('reason') ?? '').trim(), refund, refundMethodId: refund ? String(form.get('method') ?? '') || null : null })
  }
  const errors = fieldErrors(cancel.error)
  const methods: PaymentMethodView[] = setup.data?.paymentMethods ?? []
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Cancel ${invoice.invoiceNo}?`}
      description="The stock comes back at the cost it left at. The invoice keeps its number and stays on record as cancelled."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Keep it
          </Button>
          <Button type="submit" form="cancel-invoice" variant="danger" disabled={cancel.isPending}>
            {cancel.isPending ? 'Cancelling…' : 'Cancel invoice'}
          </Button>
        </>
      }
    >
      <form id="cancel-invoice" onSubmit={submit} className="space-y-3" noValidate>
        <Field label="Reason" error={errors.reason}>
          {(props) => <Textarea {...props} name="reason" rows={2} maxLength={300} required autoFocus />}
        </Field>
        {invoice.amountPaid > 0 && (
          <>
            {walkIn ? (
              <p className="text-sm">The {formatMoney(invoice.amountPaid)} received is paid back to the customer.</p>
            ) : (
              <Checkbox checked={refund} onChange={(e) => setRefund(e.target.checked)} label={`Pay the ${formatMoney(invoice.amountPaid)} back now (otherwise it stays as ${invoice.customerName}'s credit)`} />
            )}
            {refund && (
              <Field label="Pay back by" hint="Leave as received to refund each payment the way it came.">
                {(props) => (
                  <Select {...props} name="method" defaultValue="">
                    <option value="">As received</option>
                    {methods.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            )}
          </>
        )}
        {cancel.error && !errors.reason && <Alert variant="error">{errorMessage(cancel.error)}</Alert>}
      </form>
    </Dialog>
  )
}
