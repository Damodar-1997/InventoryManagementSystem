import type { EmailStatusView, InvoiceView, MessagingStatus, SalesSettings, WhatsAppStatusView } from '@ims/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Mail, MessageCircle } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { buttonVariants } from '@/components/ui/button-variants'
import { Dialog } from '@/components/ui/dialog'
import { Field, Input } from '@/components/ui/form'
import { useCan } from '@/lib/access'
import { api, errorMessage } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { useT } from '@/lib/i18n'
import { fieldErrors } from '../products/queries'
import { useMessaging, useWhatsAppSettings } from './queries'
import { billMessage, formatMobile, whatsAppNumber, whatsAppUrl } from './share'

const emailsKey = (invoiceId: string) => ['sales', 'invoice', invoiceId, 'emails'] as const
const whatsAppKey = (invoiceId: string) => ['sales', 'invoice', invoiceId, 'whatsapp'] as const
const statusText = { pending: 'Sending', sent: 'Sent', failed: 'Not sent' } as const
const statusVariant = { pending: 'warning', sent: 'success', failed: 'danger' } as const

/**
 * For when WhatsApp is not connected: a link that opens WhatsApp with the message typed in, to the customer's mobile
 * when there is one. With WhatsApp connected, screens send through the server instead and nothing opens.
 */
export function WhatsAppLinkButton({ phone, text, label = 'WhatsApp', size }: { phone: string | null | undefined; text: string; label?: string; size?: 'sm' }) {
  const t = useT()
  const number = whatsAppNumber(phone)
  return (
    <a
      href={whatsAppUrl(phone, text)}
      target="_blank"
      rel="noopener noreferrer"
      className={buttonVariants({ variant: 'outline', size })}
      title={number ? t('Opens WhatsApp with the message for {phone}', { phone: phone ?? '' }) : t('Opens WhatsApp: choose who to send it to')}
    >
      <MessageCircle aria-hidden /> {label}
    </a>
  )
}

/** "WhatsApp" and "Email" for a saved bill (billing screen after saving, invoice page). */
export function ShareBillButtons({ invoice, settings, messaging: known, size }: {
  invoice: InvoiceView
  settings?: SalesSettings | null
  messaging?: MessagingStatus | null
  size?: 'sm'
}) {
  const t = useT()
  const { can } = useCan()
  const canEmail = can({ feature: 'SALES', permission: 'sales.view' })
  const options = useWhatsAppSettings(settings)
  const messaging = useMessaging(known)
  const [sending, setSending] = useState<'whatsapp' | 'email' | null>(null)
  const cancelled = invoice.status === 'cancelled'
  return (
    <>
      {messaging?.whatsAppReady ? (
        !cancelled && (
          <Button variant="outline" size={size} onClick={() => setSending('whatsapp')}>
            <MessageCircle aria-hidden /> WhatsApp
          </Button>
        )
      ) : (
        <WhatsAppLinkButton phone={invoice.customerPhone} text={billMessage(invoice, options)} size={size} />
      )}
      {canEmail && (
        <Button variant="outline" size={size} onClick={() => setSending('email')}>
          <Mail aria-hidden /> {t('Email')}
        </Button>
      )}
      {sending === 'email' && <EmailBillDialog invoice={invoice} onClose={() => setSending(null)} />}
      {sending === 'whatsapp' && <WhatsAppBillDialog invoice={invoice} onClose={() => setSending(null)} />}
    </>
  )
}

function WhatsAppBillDialog({ invoice, onClose }: { invoice: InvoiceView; onClose: () => void }) {
  const t = useT()
  const queryClient = useQueryClient()
  const send = useMutation({
    mutationFn: (to: string) => api.send<WhatsAppStatusView>('POST', `/api/v1/sales/invoices/${invoice.id}/whatsapp`, { to: to || null }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: whatsAppKey(invoice.id) }),
  })
  const errors = fieldErrors(send.error)
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    send.mutate(String(new FormData(event.currentTarget).get('to') ?? '').trim())
  }
  return (
    <Dialog open onClose={onClose} title={`WhatsApp ${invoice.invoiceNo}`} description={t('Sent from your WhatsApp Business number. Nothing opens on this screen.')}>
      {send.isSuccess ? (
        <div className="space-y-3">
          <Alert variant="success">{t('The bill is on its way to {mobile} on WhatsApp.', { mobile: formatMobile(send.data.toNumber) })}</Alert>
          <Button onClick={onClose}>{t('Close')}</Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-3" noValidate>
          <Field label={t('WhatsApp number')} error={errors.to}>
            {(props) => <Input {...props} name="to" inputMode="tel" autoComplete="off" autoFocus defaultValue={invoice.customerPhone ?? ''} placeholder="98765 43210" />}
          </Field>
          {send.error && !errors.to && <Alert variant="error">{errorMessage(send.error)}</Alert>}
          <div className="flex gap-2">
            <Button type="submit" disabled={send.isPending}>
              <MessageCircle aria-hidden /> {send.isPending ? t('Sending…') : t('Send')}
            </Button>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('Cancel')}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  )
}

function EmailBillDialog({ invoice, onClose }: { invoice: InvoiceView; onClose: () => void }) {
  const t = useT()
  const queryClient = useQueryClient()
  const send = useMutation({
    mutationFn: (to: string) => api.send<EmailStatusView>('POST', `/api/v1/sales/invoices/${invoice.id}/email`, { to: to || null }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: emailsKey(invoice.id) }),
  })
  const errors = fieldErrors(send.error)
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    send.mutate(String(new FormData(event.currentTarget).get('to') ?? '').trim())
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('Email {number}', { number: invoice.invoiceNo })}
      description={t('The bill goes from your business mailbox (Business Settings → E-mail).')}
    >
      {send.isSuccess ? (
        <div className="space-y-3">
          <Alert variant="success">{t('The bill is on its way to {email}.', { email: send.data.toAddress })}</Alert>
          <Button onClick={onClose}>{t('Close')}</Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-3" noValidate>
          <Field label={t('Customer e-mail')} hint={t('Leave empty to use the e-mail saved for the customer.')} error={errors.to}>
            {(props) => <Input {...props} name="to" type="email" autoComplete="off" autoFocus placeholder="customer@example.com" />}
          </Field>
          {send.error && !errors.to && <Alert variant="error">{errorMessage(send.error)}</Alert>}
          <div className="flex gap-2">
            <Button type="submit" disabled={send.isPending}>
              <Mail aria-hidden /> {send.isPending ? t('Sending…') : t('Send')}
            </Button>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('Cancel')}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  )
}

interface MessageRow {
  id: string
  channel: 'WhatsApp' | 'E-mail'
  to: string
  status: EmailStatusView['status']
  at: string
  lastError: string | null
}

/** What was sent to the customer for this bill (WhatsApp and e-mail), refreshed while something is still being sent. */
export function InvoiceMessages({ invoiceId }: { invoiceId: string }) {
  const t = useT()
  const refetchInterval = (query: { state: { data?: { status: string }[] } }) => (query.state.data?.some((m) => m.status === 'pending') ? 5_000 : false)
  const emails = useQuery({
    queryKey: emailsKey(invoiceId),
    queryFn: () => api.getJson<EmailStatusView[]>(`/api/v1/sales/invoices/${invoiceId}/emails`),
    refetchInterval,
  })
  const whatsApp = useQuery({
    queryKey: whatsAppKey(invoiceId),
    queryFn: () => api.getJson<WhatsAppStatusView[]>(`/api/v1/sales/invoices/${invoiceId}/whatsapp`),
    refetchInterval,
  })
  const rows: MessageRow[] = [
    ...(whatsApp.data ?? []).map((m) => ({ id: m.id, channel: 'WhatsApp' as const, to: formatMobile(m.toNumber), status: m.status, at: m.sentAt ?? m.createdAt, lastError: m.lastError })),
    ...(emails.data ?? []).map((e) => ({ id: e.id, channel: 'E-mail' as const, to: e.toAddress, status: e.status, at: e.sentAt ?? e.createdAt, lastError: e.lastError })),
  ].sort((a, b) => b.at.localeCompare(a.at))
  if (rows.length === 0) return null
  return (
    <section aria-label={t('Sent to the customer')} className="space-y-1 text-sm">
      <h3 className="font-medium">{t('Sent to the customer')}</h3>
      <ul className="space-y-1">
        {rows.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-2 text-muted-foreground">
            <Badge variant={statusVariant[m.status]}>{t(statusText[m.status])}</Badge>
            <span>{t(m.channel)}</span>
            <span className="text-foreground">{m.to}</span>
            <span>{formatDateTime(m.at)}</span>
            {m.lastError && <span className="text-danger">· {m.lastError}</span>}
          </li>
        ))}
      </ul>
    </section>
  )
}
