import type { CollectPaymentRequest, PaymentCollected } from '@ims/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field, Input, Select } from '@/components/ui/form'
import { useMeContext } from '@/lib/access'
import { api, errorMessage } from '@/lib/api'
import { fieldErrors, formatMoney, parseAmount } from '../products/queries'
import { balanceText, customerKeys, newTransactionId, salesKeys, useBillingSetup, useMessaging, useWhatsAppSettings } from './queries'
import { WhatsAppLinkButton } from './ShareBill'
import { formatMobile, receiptMessage, whatsAppNumber } from './share'

/**
 * Money received from a customer after the sale. With an invoice it is applied there first; without, to the oldest
 * unpaid invoices. Anything over what is due stays as the customer's advance.
 */
export function CollectPaymentDialog({ customerId, customerName, customerPhone, invoiceId, suggested, onClose }: {
  customerId: string
  customerName: string
  /** For the WhatsApp receipt. */
  customerPhone?: string | null
  invoiceId?: string
  suggested: number
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const setup = useBillingSetup()
  const whatsApp = useWhatsAppSettings(setup.data?.settings)
  const messaging = useMessaging(setup.data?.messaging)
  const sentByItself = Boolean(messaging?.whatsAppReceiptsAutomatic && whatsAppNumber(customerPhone))
  const { data: me } = useMeContext()
  const methods = setup.data?.paymentMethods ?? []
  const [methodId, setMethodId] = useState('')
  const [txnId] = useState(newTransactionId)
  const [done, setDone] = useState<PaymentCollected | null>(null)
  const method = methods.find((m) => m.id === methodId) ?? methods[0]
  const collect = useMutation({
    mutationFn: (body: CollectPaymentRequest) => api.send<PaymentCollected>('POST', '/api/v1/sales/payments', body),
    onSuccess: (result) => {
      setDone(result)
      void queryClient.invalidateQueries({ queryKey: salesKeys.all })
      void queryClient.invalidateQueries({ queryKey: customerKeys.all })
    },
  })
  const errors = fieldErrors(collect.error)
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const amount = parseAmount(form.get('amount'))
    if (!method) return
    collect.mutate({
      clientTransactionId: txnId,
      customerId,
      paymentMethodId: method.id,
      amount: amount === null || Number.isNaN(amount) ? 0 : amount,
      reference: String(form.get('reference') ?? '').trim() || null,
      invoiceId: invoiceId ?? null,
    })
  }

  if (done) {
    return (
      <Dialog
        open
        onClose={onClose}
        title={`Received ${formatMoney(done.payment.amount)}`}
        description={`Receipt ${done.payment.receiptNo} · ${customerName} now ${balanceText(done.customerBalance, formatMoney).toLowerCase()}`}
        footer={
          <>
            {!sentByItself && (
              <WhatsAppLinkButton
                phone={customerPhone}
                label="Send receipt on WhatsApp"
                text={receiptMessage(me?.tenant?.displayName ?? '', customerName, done.payment, done.customerBalance, whatsApp)}
              />
            )}
            <Button autoFocus onClick={onClose}>
              Done
            </Button>
          </>
        }
      >
        {sentByItself && <p className="mb-2 text-sm text-muted-foreground">The receipt is being sent on WhatsApp to {formatMobile(whatsAppNumber(customerPhone)!)}.</p>}
        <ul className="space-y-1 text-sm">
          {done.payment.allocations.map((a) => (
            <li key={a.invoiceId}>
              {formatMoney(a.amount)} to <span className="font-mono">{a.invoiceNo}</span>
            </li>
          ))}
          {done.payment.unallocated > 0 && <li>{formatMoney(done.payment.unallocated)} kept as advance</li>}
        </ul>
      </Dialog>
    )
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Receive payment from ${customerName}`}
      description={invoiceId ? 'Applied to this invoice; any extra stays as their advance.' : 'Applied to their oldest unpaid invoices first; any extra stays as their advance.'}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="collect-payment" disabled={collect.isPending || !method}>
            {collect.isPending ? 'Saving…' : 'Save receipt'}
          </Button>
        </>
      }
    >
      <form id="collect-payment" onSubmit={submit} className="space-y-3" noValidate>
        <Field label="Amount received, ₹" error={errors.amount}>
          {(props) => <Input {...props} name="amount" inputMode="decimal" defaultValue={suggested > 0 ? String(suggested) : ''} required autoFocus />}
        </Field>
        <Field label="Paid by" error={errors.paymentMethodId}>
          {(props) => (
            <Select {...props} value={method?.id ?? ''} onChange={(e) => setMethodId(e.target.value)}>
              {methods.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {method && method.methodType !== 'cash' && (
          <Field label={method.requiresReference ? 'Reference number' : 'Reference (optional)'} error={errors.reference}>
            {(props) => <Input {...props} name="reference" maxLength={50} />}
          </Field>
        )}
        {collect.error && Object.keys(errors).length === 0 && <Alert variant="error">{errorMessage(collect.error)}</Alert>}
      </form>
    </Dialog>
  )
}
