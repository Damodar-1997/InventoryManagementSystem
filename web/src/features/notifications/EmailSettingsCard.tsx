import type { EmailSecurity, EmailSettingsView, EmailStatusView, UpdateEmailSettingsRequest } from '@ims/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { QueryState } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, Input, PasswordInput, Select } from '@/components/ui/form'
import { useCan } from '@/lib/access'
import { api, errorMessage } from '@/lib/api'
import { fieldErrors } from '../products/queries'
import { notificationKeys } from './queries'

/**
 * Business settings: the mailbox bills are e-mailed from (any SMTP mailbox: Gmail or Outlook with an app password, Zoho,
 * your host). The password is stored encrypted on the server and never shown again.
 */
export function EmailSettingsCard() {
  const { has } = useCan()
  const queryClient = useQueryClient()
  const settings = useQuery({ queryKey: notificationKeys.email, queryFn: () => api.getJson<EmailSettingsView>('/api/v1/settings/email') })
  const save = useMutation({
    mutationFn: (body: UpdateEmailSettingsRequest) => api.send<EmailSettingsView>('PUT', '/api/v1/settings/email', body),
    onSuccess: (saved) => queryClient.setQueryData(notificationKeys.email, saved),
  })
  const test = useMutation({ mutationFn: (to: string) => api.send<EmailStatusView>('POST', '/api/v1/settings/email/test', { to: to || null }) })
  const [testTo, setTestTo] = useState('')
  const readOnly = !has('settings.manage')
  const errors = fieldErrors(save.error)
  const testErrors = fieldErrors(test.error)

  return (
    <Card>
      <CardHeader>
        <CardTitle>E-mail</CardTitle>
        <CardDescription>The mailbox bills are sent from. For Gmail, turn on 2-step verification and use an app password.</CardDescription>
      </CardHeader>
      <CardContent>
        <QueryState query={settings}>
          {(data) => {
            const submit = (event: FormEvent<HTMLFormElement>) => {
              event.preventDefault()
              const form = new FormData(event.currentTarget)
              const value = (name: string) => String(form.get(name) ?? '').trim()
              const password = String(form.get('password') ?? '')
              save.mutate({
                host: value('host'),
                port: Number(value('port') || 0),
                security: value('security') as EmailSecurity,
                userName: value('userName') || null,
                password: password === '' ? null : password,
                fromAddress: value('fromAddress') || null,
                fromName: value('fromName') || null,
              })
              event.currentTarget.querySelector<HTMLInputElement>('input[name=password]')!.value = ''
            }
            return (
              <div className="space-y-4">
                <form onSubmit={submit} className="space-y-3" noValidate>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field label="SMTP server" hint="e.g. smtp.gmail.com. Leave empty to turn e-mail off." error={errors.host} className="sm:col-span-2">
                      {(props) => <Input {...props} name="host" autoComplete="off" spellCheck={false} defaultValue={data.host ?? ''} disabled={readOnly} />}
                    </Field>
                    <Field label="Port" error={errors.port}>
                      {(props) => (
                        <Select {...props} name="port" defaultValue={String(data.port)} disabled={readOnly}>
                          {[587, 465, 25, 2525].map((p) => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </Select>
                      )}
                    </Field>
                    <Field label="Security" error={errors.security}>
                      {(props) => (
                        <Select {...props} name="security" defaultValue={data.security} disabled={readOnly}>
                          <option value="starttls">STARTTLS (port 587)</option>
                          <option value="ssl">SSL/TLS (port 465)</option>
                          <option value="none">None (not recommended)</option>
                        </Select>
                      )}
                    </Field>
                    <Field label="User name" error={errors.userName}>
                      {(props) => <Input {...props} name="userName" autoComplete="off" spellCheck={false} defaultValue={data.userName ?? ''} disabled={readOnly} />}
                    </Field>
                    <Field label="Password" hint={data.hasPassword ? 'Saved. Leave empty to keep it.' : 'The app password for the mailbox.'} error={errors.password}>
                      {(props) => <PasswordInput {...props} name="password" autoComplete="new-password" disabled={readOnly} />}
                    </Field>
                    <Field label="From e-mail" error={errors.fromAddress} className="sm:col-span-2">
                      {(props) => <Input {...props} name="fromAddress" type="email" autoComplete="off" defaultValue={data.fromAddress ?? ''} disabled={readOnly} />}
                    </Field>
                    <Field label="From name" hint="The business name when empty." error={errors.fromName}>
                      {(props) => <Input {...props} name="fromName" maxLength={100} defaultValue={data.fromName ?? ''} disabled={readOnly} />}
                    </Field>
                  </div>
                  {!readOnly && (
                    <Button type="submit" variant="outline" disabled={save.isPending}>
                      Save
                    </Button>
                  )}
                  {save.isSuccess && <Alert variant="success">{save.data.configured ? 'Saved. Send a test e-mail to check it.' : 'E-mail is off.'}</Alert>}
                  {save.error && Object.keys(errors).length === 0 && <Alert variant="error">{errorMessage(save.error)}</Alert>}
                </form>
                {data.configured && !readOnly && (
                  <div className="flex flex-wrap items-end gap-2 border-t pt-4">
                    <Field label="Send a test e-mail to" hint="Your own e-mail when empty." error={testErrors.to} className="w-72">
                      {(props) => <Input {...props} type="email" value={testTo} onChange={(e) => setTestTo(e.target.value)} />}
                    </Field>
                    <Button variant="outline" onClick={() => test.mutate(testTo.trim())} disabled={test.isPending}>
                      Send test
                    </Button>
                    {test.isSuccess && <Alert variant="success">Queued for {test.data.toAddress}. If it does not arrive, the bell tells you why.</Alert>}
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
