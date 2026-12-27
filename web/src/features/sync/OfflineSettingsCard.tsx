import { Alert } from '@/components/ui/alert'
import { QueryState } from '@/components/common'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, Input } from '@/components/ui/form'
import { Switch } from '@/components/ui/switch'
import { errorMessage } from '@/lib/api'
import { fieldErrors } from '../products/queries'
import { useOfflineSettings, useSaveOfflineSettings } from './queries'

/** Business settings: offline billing on phones (shown to those who manage settings). */
export function OfflineSettingsCard() {
  const settings = useOfflineSettings()
  const save = useSaveOfflineSettings()
  const errors = fieldErrors(save.error)
  return (
    <Card id="offline">
      <CardHeader>
        <CardTitle>Offline billing on phones</CardTitle>
        <CardDescription>Phones can make bills without internet. They are sent to the server when the internet is back.</CardDescription>
      </CardHeader>
      <CardContent>
        <QueryState query={settings}>
          {(data) => (
            <div className="space-y-3">
              <label className="flex items-center gap-3 text-sm">
                <Switch
                  checked={data.allowNegativeStock}
                  disabled={save.isPending}
                  onCheckedChange={(on) => save.mutate({ ...data, allowNegativeStock: on })}
                  aria-label="Allow offline sales when the server has less stock"
                />
                Allow offline sales when the server has less stock (stock goes below zero and you are told). When off, such a sale waits for your decision.
              </label>
              <Field
                label="Phone PIN works for (hours)"
                hint="After this many hours without internet, the user must sign in online again. 1 to 720 hours."
                error={errors.graceHours}
                className="w-72"
              >
                {(props) => (
                  <Input
                    {...props}
                    type="number"
                    min={1}
                    max={720}
                    defaultValue={data.graceHours}
                    onBlur={(e) => {
                      const hours = Number(e.target.value)
                      if (Number.isInteger(hours) && hours !== data.graceHours) save.mutate({ ...data, graceHours: hours })
                    }}
                  />
                )}
              </Field>
              {save.error && !errors.graceHours && <Alert variant="error">{errorMessage(save.error)}</Alert>}
            </div>
          )}
        </QueryState>
      </CardContent>
    </Card>
  )
}
