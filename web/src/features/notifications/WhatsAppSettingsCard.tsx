import type { UpdateWhatsAppSettingsRequest, WhatsAppSettingsView, WhatsAppStatusView } from '@ims/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { QueryState } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, Input, PasswordInput } from '@/components/ui/form'
import { useCan } from '@/lib/access'
import { api, errorMessage } from '@/lib/api'
import { fieldErrors } from '../products/queries'
import { salesKeys } from '../sales/queries'
import { formatMobile } from '../sales/share'
import { notificationKeys } from './queries'

const templates = [
  {
    name: 'billTemplate',
    label: 'Bill template',
    example: 'Hello {{1}}, thank you for shopping at {{2}}. Your bill {{3}} for {{4}} is ready. Amount due: {{5}}.',
    values: '{{1}} customer · {{2}} business · {{3}} bill number · {{4}} total · {{5}} due',
  },
  {
    name: 'receiptTemplate',
    label: 'Payment receipt template (optional)',
    example: 'Hello {{1}}, {{2}} received your payment of {{3}} (receipt {{4}}). Balance due: {{5}}. Thank you!',
    values: '{{1}} customer · {{2}} business · {{3}} amount · {{4}} receipt number · {{5}} balance due',
  },
  {
    name: 'reminderTemplate',
    label: 'Due reminder template (optional)',
    example: 'Hello {{1}}, this is a reminder from {{2}} that {{3}} is due on your account. Please ignore if already paid.',
    values: '{{1}} customer · {{2}} business · {{3}} amount due',
  },
] as const

/**
 * Business settings: the business's own WhatsApp Business number (Meta WhatsApp Cloud API), so bills, receipts and
 * reminders go to customers by themselves. Meta bills the business for each message. The token is never shown again.
 */
export function WhatsAppSettingsCard() {
  const { has } = useCan()
  const queryClient = useQueryClient()
  const settings = useQuery({ queryKey: notificationKeys.whatsApp, queryFn: () => api.getJson<WhatsAppSettingsView>('/api/v1/settings/whatsapp') })
  const save = useMutation({
    mutationFn: (body: UpdateWhatsAppSettingsRequest) => api.send<WhatsAppSettingsView>('PUT', '/api/v1/settings/whatsapp', body),
    onSuccess: (saved) => {
      queryClient.setQueryData(notificationKeys.whatsApp, saved)
      void queryClient.invalidateQueries({ queryKey: salesKeys.messaging })
      void queryClient.invalidateQueries({ queryKey: salesKeys.setup })
    },
  })
  const test = useMutation({ mutationFn: (to: string) => api.send<WhatsAppStatusView>('POST', '/api/v1/settings/whatsapp/test', { to }) })
  const [testTo, setTestTo] = useState('')
  const readOnly = !has('settings.manage')
  const errors = fieldErrors(save.error)
  const testErrors = fieldErrors(test.error)

  return (
    <Card id="whatsapp">
      <CardHeader>
        <CardTitle>WhatsApp</CardTitle>
        <CardDescription>
          Connect your WhatsApp Business number and bills go to the customer&apos;s WhatsApp by themselves. It uses Meta&apos;s WhatsApp Cloud API: Meta charges
          your business a small fee per message, and each message type needs a template approved in WhatsApp Manager (category: Utility).
        </CardDescription>
      </CardHeader>
      <CardContent>
        <QueryState query={settings}>
          {(data) => {
            const submit = (event: FormEvent<HTMLFormElement>) => {
              event.preventDefault()
              const form = new FormData(event.currentTarget)
              const value = (name: string) => String(form.get(name) ?? '').trim() || null
              const token = String(form.get('accessToken') ?? '')
              save.mutate({
                phoneNumberId: value('phoneNumberId') ?? '',
                accessToken: token === '' ? null : token.trim(),
                billTemplate: value('billTemplate'),
                receiptTemplate: value('receiptTemplate'),
                reminderTemplate: value('reminderTemplate'),
                languageCode: value('languageCode'),
              })
              event.currentTarget.querySelector<HTMLInputElement>('input[name=accessToken]')!.value = ''
            }
            return (
              <div className="space-y-4">
                <details className="rounded-md border bg-muted/40 p-3 text-sm">
                  <summary className="cursor-pointer font-medium">How to set it up</summary>
                  <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted-foreground">
                    <li>In Meta for Developers, create a Business app and add the WhatsApp product. Add and verify your business phone number.</li>
                    <li>From WhatsApp → API setup, copy the <b>Phone number ID</b>.</li>
                    <li>In Business Settings → System users, create a system user, give it the app with WhatsApp permissions, and generate a <b>permanent access token</b>.</li>
                    <li>In WhatsApp Manager → Message templates, create the templates below (Utility) and wait for approval. Enter their exact names here.</li>
                  </ol>
                </details>
                <form onSubmit={submit} className="space-y-3" noValidate>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Phone number ID" hint="Digits from WhatsApp → API setup. Leave empty to disconnect." error={errors.phoneNumberId}>
                      {(props) => <Input {...props} name="phoneNumberId" inputMode="numeric" autoComplete="off" defaultValue={data.phoneNumberId ?? ''} disabled={readOnly} />}
                    </Field>
                    <Field label="Permanent access token" hint={data.hasAccessToken ? 'Saved. Leave empty to keep it.' : 'From your system user in Meta Business Settings.'} error={errors.accessToken}>
                      {(props) => <PasswordInput {...props} name="accessToken" autoComplete="off" disabled={readOnly} />}
                    </Field>
                    {templates.map((t) => (
                      <Field key={t.name} label={t.label} hint={`Values: ${t.values}. Example: ${t.example}`} error={errors[t.name]}>
                        {(props) => <Input {...props} name={t.name} autoComplete="off" spellCheck={false} placeholder={t.name === 'billTemplate' ? 'bill_ready' : ''} defaultValue={data[t.name] ?? ''} disabled={readOnly} />}
                      </Field>
                    ))}
                    <Field label="Template language" hint="As in WhatsApp Manager: en, en_US, hi…" error={errors.languageCode}>
                      {(props) => <Input {...props} name="languageCode" autoComplete="off" defaultValue={data.languageCode} disabled={readOnly} className="w-32" />}
                    </Field>
                  </div>
                  {!readOnly && (
                    <Button type="submit" variant="outline" disabled={save.isPending}>
                      Save
                    </Button>
                  )}
                  {save.isSuccess && <Alert variant="success">{save.data.configured ? 'Connected. Send a test message to check it.' : 'WhatsApp is disconnected.'}</Alert>}
                  {save.error && Object.keys(errors).length === 0 && <Alert variant="error">{errorMessage(save.error)}</Alert>}
                </form>
                {data.configured && !readOnly && (
                  <div className="flex flex-wrap items-end gap-2 border-t pt-4">
                    <Field label="Send Meta's hello_world test to" error={testErrors.to} className="w-64">
                      {(props) => <Input {...props} inputMode="tel" placeholder="98765 43210" value={testTo} onChange={(e) => setTestTo(e.target.value)} />}
                    </Field>
                    <Button variant="outline" onClick={() => test.mutate(testTo.trim())} disabled={test.isPending}>
                      Send test
                    </Button>
                    {test.isSuccess && <Alert variant="success">Queued for {formatMobile(test.data.toNumber)}. If it does not arrive, the bell tells you why.</Alert>}
                    {test.error && !testErrors.to && <Alert variant="error">{errorMessage(test.error)}</Alert>}
                  </div>
                )}
              </div>
            )
          }}
        </QueryState>
      </CardContent>
    </Card>
  )
}
