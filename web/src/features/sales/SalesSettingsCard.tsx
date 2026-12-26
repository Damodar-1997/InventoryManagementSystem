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

/** Billing rules (Business settings): round-off, the discount allowed without a manager, and free price editing. */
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
              const limit = parseAmount(new FormData(event.currentTarget).get('discountLimitPercent'))
              save.mutate({ ...data, discountLimitPercent: limit === null || Number.isNaN(limit) ? -1 : limit })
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
                <div className="flex items-end gap-2">
                  <Field label="Discount allowed without a manager, %" error={errors.discountLimitPercent} className="w-72">
                    {(props) => <Input {...props} name="discountLimitPercent" inputMode="decimal" defaultValue={data.discountLimitPercent} disabled={readOnly} />}
                  </Field>
                  {!readOnly && (
                    <Button type="submit" variant="outline" disabled={save.isPending}>
                      Save
                    </Button>
                  )}
                </div>
                {save.error && !errors.discountLimitPercent && <Alert variant="error">{errorMessage(save.error)}</Alert>}
              </form>
            )
          }}
        </QueryState>
      </CardContent>
    </Card>
  )
}
