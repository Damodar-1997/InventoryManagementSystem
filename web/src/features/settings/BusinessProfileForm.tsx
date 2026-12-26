import type { BusinessProfile, UpdateBusinessProfileRequest } from '@ims/shared'
import type { FormEvent } from 'react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, Input, Select } from '@/components/ui/form'
import { text } from '@/lib/formData'
import { errorMessage } from '@/lib/api'
import { months } from '@/lib/india'

export interface BusinessProfileFormProps {
  profile: BusinessProfile
  readOnly?: boolean
  saving: boolean
  error: unknown
  saved: boolean
  onSave: (request: UpdateBusinessProfileRequest) => void
}

/** Name, address, contact and fiscal year: used by Business Settings and by the Super Admin's tenant page. */
export function BusinessProfileForm({ profile, readOnly, saving, error, saved, onSave }: BusinessProfileFormProps) {
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    onSave({
      legalName: text(form, 'legalName') ?? '',
      displayName: text(form, 'displayName') ?? '',
      addressLine1: text(form, 'addressLine1'),
      addressLine2: text(form, 'addressLine2'),
      city: text(form, 'city'),
      postalCode: text(form, 'postalCode'),
      phone: text(form, 'phone'),
      email: text(form, 'email'),
      timeZone: profile.timeZone,
      fiscalYearStartMonth: Number(form.get('fiscalYearStartMonth') ?? profile.fiscalYearStartMonth),
    })
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {error ? <Alert variant="error">{errorMessage(error)}</Alert> : null}
      {saved && <Alert variant="success">Business details saved.</Alert>}
      <fieldset disabled={readOnly} className="grid gap-4 sm:grid-cols-2">
        <Field label="Business name" hint="Shown in the app and on documents.">
          {(props) => <Input {...props} name="displayName" defaultValue={profile.displayName} required />}
        </Field>
        <Field label="Legal name">{(props) => <Input {...props} name="legalName" defaultValue={profile.legalName} required />}</Field>
        <Field label="Address line 1" className="sm:col-span-2">
          {(props) => <Input {...props} name="addressLine1" defaultValue={profile.addressLine1 ?? ''} autoComplete="address-line1" />}
        </Field>
        <Field label="Address line 2" className="sm:col-span-2">
          {(props) => <Input {...props} name="addressLine2" defaultValue={profile.addressLine2 ?? ''} autoComplete="address-line2" />}
        </Field>
        <Field label="City">{(props) => <Input {...props} name="city" defaultValue={profile.city ?? ''} autoComplete="address-level2" />}</Field>
        <Field label="PIN code">
          {(props) => <Input {...props} name="postalCode" defaultValue={profile.postalCode ?? ''} inputMode="numeric" pattern="[0-9]{6}" maxLength={6} />}
        </Field>
        <Field label="Phone">{(props) => <Input {...props} name="phone" type="tel" defaultValue={profile.phone ?? ''} />}</Field>
        <Field label="Email">{(props) => <Input {...props} name="email" type="email" defaultValue={profile.email ?? ''} />}</Field>
        <Field label="Financial year starts in" hint="April for most Indian businesses.">
          {(props) => (
            <Select {...props} name="fiscalYearStartMonth" defaultValue={String(profile.fiscalYearStartMonth)}>
              {months.map((month, index) => (
                <option key={month} value={index + 1}>
                  {month}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Currency and time zone">{(props) => <Input {...props} value={`${profile.currencyCode} · ${profile.timeZone}`} readOnly disabled />}</Field>
      </fieldset>
      {!readOnly && (
        <Button type="submit" disabled={saving}>
          {saving ? 'Saving…' : 'Save details'}
        </Button>
      )}
    </form>
  )
}
