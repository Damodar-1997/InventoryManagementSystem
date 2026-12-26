import type { NotificationSettings } from '@ims/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { QueryState } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, Input } from '@/components/ui/form'
import { Switch } from '@/components/ui/switch'
import { useCan } from '@/lib/access'
import { api, errorMessage } from '@/lib/api'
import { fieldErrors } from '../products/queries'
import { notificationKeys } from './queries'

const toggles: { key: keyof NotificationSettings; label: string }[] = [
  { key: 'newBill', label: 'New bill: owners, managers and accountants of the branch' },
  { key: 'billCancelled', label: 'Bill cancelled' },
  { key: 'paymentReceived', label: 'Payment received from a customer' },
  { key: 'lowStock', label: 'Low stock and out of stock' },
  { key: 'dailySummary', label: 'Daily sales summary for owners and managers' },
  { key: 'whatsAppBillsAutomatically', label: 'Send every bill to the customer on WhatsApp (when WhatsApp is connected and a mobile number is entered)' },
  { key: 'whatsAppReceiptsAutomatically', label: 'Send payment receipts to the customer on WhatsApp (needs the receipt template)' },
  { key: 'emailBillsAutomatically', label: 'E-mail every bill to the customer when an e-mail address is entered or saved' },
]

/** Business settings: which notifications are sent, the time of the daily summary, and automatic bill e-mails. */
export function NotificationSettingsCard() {
  const { has } = useCan()
  const queryClient = useQueryClient()
  const settings = useQuery({ queryKey: notificationKeys.settings, queryFn: () => api.getJson<NotificationSettings>('/api/v1/notifications/settings') })
  const save = useMutation({
    mutationFn: (body: NotificationSettings) => api.send<NotificationSettings>('PUT', '/api/v1/notifications/settings', body),
    onSuccess: (saved) => queryClient.setQueryData(notificationKeys.settings, saved),
  })
  const readOnly = !has('notifications.settings.manage')
  const errors = fieldErrors(save.error)
  return (
    <Card id="notifications">
      <CardHeader>
        <CardTitle>Notifications</CardTitle>
        <CardDescription>What the bell shows your team. Cashiers are not told about each other's bills.</CardDescription>
      </CardHeader>
      <CardContent>
        <QueryState query={settings}>
          {(data) => (
            <div className="space-y-3">
              {toggles.map((t) => (
                <label key={t.key} className="flex items-center gap-3 text-sm">
                  <Switch
                    checked={Boolean(data[t.key])}
                    disabled={readOnly || save.isPending}
                    onCheckedChange={(on) => save.mutate({ ...data, [t.key]: on })}
                    aria-label={t.label}
                  />
                  {t.label}
                </label>
              ))}
              <Field label="Send the daily summary at" hint="In your business's time zone." error={errors.dailySummaryTime} className="w-56">
                {(props) => (
                  <Input
                    {...props}
                    type="time"
                    defaultValue={data.dailySummaryTime}
                    disabled={readOnly || !data.dailySummary}
                    onBlur={(e) => e.target.value && e.target.value !== data.dailySummaryTime && save.mutate({ ...data, dailySummaryTime: e.target.value })}
                  />
                )}
              </Field>
              {save.error && !errors.dailySummaryTime && <Alert variant="error">{errorMessage(save.error)}</Alert>}
            </div>
          )}
        </QueryState>
      </CardContent>
    </Card>
  )
}
