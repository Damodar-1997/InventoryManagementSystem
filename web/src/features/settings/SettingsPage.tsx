import type { BusinessProfile, UpdateBusinessProfileRequest, UpdateGstProfileRequest } from '@ims/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Store } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { PageHeader, QueryState } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { PictureField } from '@/components/pictures'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, Input, Select } from '@/components/ui/form'
import { text } from '@/lib/formData'
import { InventorySettingsCard } from '@/features/inventory/ExpiryPage'
import { SalesSettingsCard } from '@/features/sales/SalesSettingsCard'
import { EmailSettingsCard } from '@/features/notifications/EmailSettingsCard'
import { NotificationSettingsCard } from '@/features/notifications/NotificationSettingsCard'
import { WhatsAppSettingsCard } from '@/features/notifications/WhatsAppSettingsCard'
import { OfflineSettingsCard } from '@/features/sync/OfflineSettingsCard'
import { useCan } from '@/lib/access'
import { api, errorMessage } from '@/lib/api'
import { gstinPattern, gstStates } from '@/lib/india'
import { meContextKey } from '@/lib/queryClient'
import { BusinessProfileForm } from './BusinessProfileForm'

const key = ['settings', 'business'] as const

export function SettingsPage() {
  const { can, has } = useCan()
  const queryClient = useQueryClient()
  const profile = useQuery({ queryKey: key, queryFn: () => api.getJson<BusinessProfile>('/api/v1/settings/business') })
  const onSaved = (saved: BusinessProfile) => {
    queryClient.setQueryData(key, saved)
    void queryClient.invalidateQueries({ queryKey: meContextKey }) // the header shows the business name
  }
  const save = useMutation({
    mutationFn: (body: UpdateBusinessProfileRequest) => api.send<BusinessProfile>('PUT', '/api/v1/settings/business', body),
    onSuccess: onSaved,
  })

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PageHeader title="Business Settings" description="Your business details, used across the app and on invoices." />
      <QueryState query={profile}>
        {(data) => (
          <>
            <Card>
              <CardHeader>
                <CardTitle>Business details</CardTitle>
              </CardHeader>
              <CardContent className="space-y-5">
                <PictureField
                  label="Business logo"
                  hint="Shown in the menu for everyone in your business. JPEG, PNG or WebP, up to 2 MB; a square picture looks best."
                  path="/api/v1/me/logo"
                  pictureId={data.logoId}
                  uploadPath="/api/v1/settings/logo"
                  canEdit={has('settings.manage')}
                  fallback={<Store className="size-8 text-muted-foreground" aria-hidden />}
                  onChanged={(logoId) => onSaved({ ...data, logoId })}
                />
                <BusinessProfileForm
                  profile={data}
                  readOnly={!has('settings.manage')}
                  saving={save.isPending}
                  error={save.error}
                  saved={save.isSuccess}
                  onSave={(body) => save.mutate(body)}
                />
              </CardContent>
            </Card>
            {can({ feature: 'GST' }) && <GstCard profile={data} readOnly={!has('gst.settings.manage')} onSaved={onSaved} />}
            {can({ feature: 'INVENTORY', permission: 'inventory.view' }) && <InventorySettingsCard />}
            {can({ feature: 'SALES', permission: 'sales.view' }) && <SalesSettingsCard />}
            {can({ feature: 'NOTIFICATIONS', permission: 'notifications.view' }) && <NotificationSettingsCard />}
            {can({ feature: 'SALES', permission: 'sales.view' }) && <EmailSettingsCard />}
            {can({ feature: 'SALES', permission: 'sales.view' }) && <WhatsAppSettingsCard />}
            {can({ feature: 'OFFLINE_BILLING', permission: 'settings.manage' }) && <OfflineSettingsCard />}
          </>
        )}
      </QueryState>
    </div>
  )
}

function GstCard({ profile, readOnly, onSaved }: { profile: BusinessProfile; readOnly: boolean; onSaved: (profile: BusinessProfile) => void }) {
  const [scheme, setScheme] = useState(profile.gstScheme)
  const save = useMutation({
    mutationFn: (body: UpdateGstProfileRequest) => api.send<BusinessProfile>('PUT', '/api/v1/settings/gst', body),
    onSuccess: onSaved,
  })
  const registered = scheme !== 'unregistered'

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    save.mutate({
      gstScheme: scheme,
      gstin: registered ? (text(form, 'gstin')?.toUpperCase() ?? null) : null,
      pan: registered ? null : (text(form, 'pan')?.toUpperCase() ?? null),
      stateCode: registered ? null : text(form, 'stateCode'),
    })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>GST registration</CardTitle>
        <CardDescription>For a registered business, the state and PAN are taken from the GSTIN.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="space-y-4">
          {save.error && <Alert variant="error">{errorMessage(save.error)}</Alert>}
          {save.isSuccess && <Alert variant="success">GST details saved.</Alert>}
          <fieldset disabled={readOnly} className="grid gap-4 sm:grid-cols-2">
            <Field label="GST scheme">
              {(props) => (
                <Select {...props} value={scheme} onChange={(event) => setScheme(event.target.value as BusinessProfile['gstScheme'])}>
                  <option value="unregistered">Not registered</option>
                  <option value="regular">Regular</option>
                  <option value="composition">Composition</option>
                </Select>
              )}
            </Field>
            {registered ? (
              <Field label="GSTIN" hint="15 characters, e.g. 27ABCDE1234F1Z5.">
                {(props) => (
                  <Input {...props} name="gstin" defaultValue={profile.gstin ?? ''} required maxLength={15} pattern={gstinPattern} className="font-mono uppercase" />
                )}
              </Field>
            ) : (
              <>
                <Field label="State">
                  {(props) => (
                    <Select {...props} name="stateCode" defaultValue={profile.stateCode ?? ''}>
                      <option value="">Not set</option>
                      {gstStates.map((state) => (
                        <option key={state.code} value={state.code}>
                          {state.code} · {state.name}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Field label="PAN">
                  {(props) => <Input {...props} name="pan" defaultValue={profile.pan ?? ''} maxLength={10} className="font-mono uppercase" />}
                </Field>
              </>
            )}
          </fieldset>
          {registered && profile.gstin && (
            <p className="text-sm text-muted-foreground">
              State: {gstStates.find((s) => s.code === profile.stateCode)?.name ?? profile.stateCode ?? '—'} · PAN: {profile.pan ?? '—'}
            </p>
          )}
          {!readOnly && (
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? 'Saving…' : 'Save GST details'}
            </Button>
          )}
        </form>
      </CardContent>
    </Card>
  )
}
