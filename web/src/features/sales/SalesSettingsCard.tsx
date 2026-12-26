import type { SalesSettings } from '@ims/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type FormEvent } from 'react'
import { QueryState } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, Input } from '@/components/ui/form'
import { Switch } from '@/components/ui/switch'
import { useCan } from '@/lib/access'
import { api, errorMessage } from '@/lib/api'
import { fieldErrors, parseAmount } from '../products/queries'
import { salesKeys, useSalesSettings } from './queries'
import { defaultFooter } from './share'

/** Billing rules (Business settings): round-off, the discount allowed without a manager, free price editing, the UPI ID for UPI QR payments, and WhatsApp messages to customers. */
export function SalesSettingsCard() {
  const { has } = useCan()
  const queryClient = useQueryClient()
  const settings = useSalesSettings()
  const save = useMutation({
    mutationFn: (body: SalesSettings) => api.send<SalesSettings>('PUT', '/api/v1/sales/settings', body),
    onSuccess: (saved) => {
      queryClient.setQueryData(salesKeys.settings, saved)
      void queryClient.invalidateQueries({ queryKey: salesKeys.setup })
    },
  })
  const readOnly = !has('settings.manage')
  const errors = fieldErrors(save.error)
  return (
    <Card>
      <CardHeader>
        <CardTitle>Billing</CardTitle>
        <CardDescription>Rules the server applies to every bill, whatever screen it comes from.</CardDescription>
      </CardHeader>
      <CardContent>
        <QueryState query={settings}>
          {(data) => {
            const submit = (event: FormEvent<HTMLFormElement>) => {
              event.preventDefault()
              const form = new FormData(event.currentTarget)
              const limit = parseAmount(form.get('discountLimitPercent'))
              save.mutate({
                ...data,
                discountLimitPercent: limit === null || Number.isNaN(limit) ? -1 : limit,
                upiId: String(form.get('upiId') ?? ''),
                upiPayeeName: String(form.get('upiPayeeName') ?? ''),
                whatsAppFooter: String(form.get('whatsAppFooter') ?? ''),
              })
            }
            return (
              <form onSubmit={submit} className="space-y-3" noValidate>
                <label className="flex items-center gap-3 text-sm">
                  <Switch checked={data.roundOff} disabled={readOnly || save.isPending} onCheckedChange={(roundOff) => save.mutate({ ...data, roundOff })} aria-label="Round bills to the rupee" />
                  Round bills to the nearest rupee
                </label>
                <label className="flex items-center gap-3 text-sm">
                  <Switch checked={data.allowPriceEdit} disabled={readOnly || save.isPending} onCheckedChange={(allowPriceEdit) => save.mutate({ ...data, allowPriceEdit })} aria-label="Let every cashier change prices" />
                  Let every cashier change prices (never below the minimum price)
                </label>
                <Field label="Discount allowed without a manager, %" error={errors.discountLimitPercent} className="w-72">
                  {(props) => <Input {...props} name="discountLimitPercent" inputMode="decimal" defaultValue={data.discountLimitPercent} disabled={readOnly} />}
                </Field>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="UPI ID for payments" hint="Customers scan a QR code for it when paying by UPI, e.g. yourshop@okhdfcbank." error={errors.upiId}>
                    {(props) => <Input {...props} name="upiId" autoComplete="off" spellCheck={false} placeholder="yourshop@okhdfcbank" defaultValue={data.upiId ?? ''} disabled={readOnly} />}
                  </Field>
                  <Field label="Name shown in UPI apps" hint="Leave empty to use the business name." error={errors.upiPayeeName}>
                    {(props) => <Input {...props} name="upiPayeeName" maxLength={50} defaultValue={data.upiPayeeName ?? ''} disabled={readOnly} />}
                  </Field>
                </div>
                <Field label="Closing line of WhatsApp messages opened on the phone" hint={`Leave empty for "${defaultFooter}"`} error={errors.whatsAppFooter}>
                  {(props) => <Input {...props} name="whatsAppFooter" maxLength={200} defaultValue={data.whatsAppFooter ?? ''} placeholder={defaultFooter} disabled={readOnly} />}
                </Field>
                {!readOnly && (
                  <Button type="submit" variant="outline" disabled={save.isPending}>
                    Save
                  </Button>
                )}
                {save.error && !errors.discountLimitPercent && !errors.upiId && !errors.upiPayeeName && !errors.whatsAppFooter && <Alert variant="error">{errorMessage(save.error)}</Alert>}
              </form>
            )
          }}
        </QueryState>
      </CardContent>
    </Card>
  )
}
