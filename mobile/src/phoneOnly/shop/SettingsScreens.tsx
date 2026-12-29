import { gstStates, type BusinessProfile, type SalesSettings } from '@ims/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Switch, View, Text } from 'react-native'
import { messageOf } from '../../errors'
import { useT } from '../../i18n'
import { showToast } from '../../toastStore'
import { colors, font, sheet, space } from '../../theme'
import { Button, Card, ErrorBox, Field, Loading, Muted, Screen, Segmented, Title } from '../../ui'
import { businessProfile, inventorySettings, salesSettings, updateBusinessProfile, updateGstProfile, updateInventorySettings, updateSalesSettings } from './admin'
import { useShopSession } from './sessionContext'

/** The shop's business details, GST, billing and stock settings (the website's Settings page). Categories and changing a product are in screens/CatalogScreens.tsx (both modes). */

function useActor() {
  const session = useShopSession()
  if (!session.context) throw new Error('Not signed in')
  return { session, actor: session.context }
}

function SwitchRow({ label, hint, value, onChange, disabled }: { label: string; hint?: string; value: boolean; onChange: (value: boolean) => void; disabled?: boolean }) {
  return (
    <View style={styles.switchRow}>
      <View style={styles.flex}>
        <Text style={styles.switchLabel}>{label}</Text>
        {hint ? <Muted>{hint}</Muted> : null}
      </View>
      <Switch value={value} onValueChange={onChange} disabled={disabled} trackColor={{ true: colors.primary }} />
    </View>
  )
}

const asText = (value: string | null | undefined) => value ?? ''
const orNull = (value: string) => value.trim() || null

export function ShopSettingsScreen() {
  const { actor } = useActor()
  const profile = useQuery({ queryKey: ['shop', 'settings', 'business'], queryFn: () => businessProfile(actor) })
  const sales = useQuery({ queryKey: ['shop', 'settings', 'sales'], queryFn: salesSettings })
  const stock = useQuery({ queryKey: ['shop', 'settings', 'inventory'], queryFn: inventorySettings })
  if (profile.isPending || sales.isPending || stock.isPending) return <Loading />
  return (
    <Screen>
      <ErrorBox message={profile.error ? messageOf(profile.error) : null} />
      {profile.data && <BusinessCard key={JSON.stringify(profile.data)} profile={profile.data} />}
      {profile.data && <GstCard key={`gst${profile.data.gstin ?? ''}${profile.data.gstScheme}`} profile={profile.data} />}
      {sales.data && <SalesCard key={JSON.stringify(sales.data)} settings={sales.data} />}
      {stock.data && <StockCard allowNegative={stock.data.allowNegativeStock} />}
    </Screen>
  )
}

function useSaved() {
  const t = useT()
  const queryClient = useQueryClient()
  const { session } = useActor()
  return () => {
    showToast(t('Saved.'))
    void queryClient.invalidateQueries({ queryKey: ['shop', 'settings'] })
    void queryClient.invalidateQueries({ queryKey: ['sales', 'setup'] })
    void session.reload()
  }
}

function BusinessCard({ profile }: { profile: BusinessProfile }) {
  const t = useT()
  const { session, actor } = useActor()
  const saved = useSaved()
  const edits = session.can({ permission: 'settings.manage' })
  const [values, setValues] = useState({
    displayName: profile.displayName,
    legalName: profile.legalName,
    addressLine1: asText(profile.addressLine1),
    addressLine2: asText(profile.addressLine2),
    city: asText(profile.city),
    postalCode: asText(profile.postalCode),
    phone: asText(profile.phone),
    email: asText(profile.email),
  })
  const set = (key: keyof typeof values) => (text: string) => setValues((v) => ({ ...v, [key]: text }))
  const save = useMutation({
    mutationFn: () =>
      updateBusinessProfile(actor, {
        displayName: values.displayName,
        legalName: values.legalName,
        addressLine1: orNull(values.addressLine1),
        addressLine2: orNull(values.addressLine2),
        city: orNull(values.city),
        postalCode: orNull(values.postalCode),
        phone: orNull(values.phone),
        email: orNull(values.email),
        timeZone: null,
        fiscalYearStartMonth: profile.fiscalYearStartMonth,
      }),
    onSuccess: saved,
  })
  return (
    <Card>
      <Title>{t('Shop details')}</Title>
      <Muted>{t('Shown on every bill.')}</Muted>
      <Field label={t('Shop name')} value={values.displayName} onChangeText={set('displayName')} editable={edits} maxLength={200} />
      <Field label={t('Legal name')} value={values.legalName} onChangeText={set('legalName')} editable={edits} maxLength={200} />
      <Field label={t('Address')} value={values.addressLine1} onChangeText={set('addressLine1')} editable={edits} maxLength={200} />
      <Field label={t('Address line 2')} value={values.addressLine2} onChangeText={set('addressLine2')} editable={edits} maxLength={200} />
      <Field label={t('City')} value={values.city} onChangeText={set('city')} editable={edits} maxLength={100} />
      <Field label={t('PIN code')} value={values.postalCode} onChangeText={set('postalCode')} editable={edits} keyboardType="number-pad" maxLength={6} />
      <Field label={t('Phone')} value={values.phone} onChangeText={set('phone')} editable={edits} keyboardType="phone-pad" maxLength={20} />
      <Field label={t('E-mail')} value={values.email} onChangeText={set('email')} editable={edits} keyboardType="email-address" autoCapitalize="none" maxLength={200} />
      <ErrorBox message={save.error ? t(messageOf(save.error)) : null} />
            {edits && <Button label={t('Save shop details')} busy={save.isPending} onPress={() => save.mutate()} />}
    </Card>
  )
}

function GstCard({ profile }: { profile: BusinessProfile }) {
  const t = useT()
  const { session, actor } = useActor()
  const saved = useSaved()
  const edits = session.can({ feature: 'GST', permission: 'gst.settings.manage' })
  const [scheme, setScheme] = useState(profile.gstScheme)
  const [gstin, setGstin] = useState(asText(profile.gstin))
  const [stateCode, setStateCode] = useState(asText(profile.stateCode))
  const [pan, setPan] = useState(asText(profile.pan))
  const state = gstStates.find((s) => s.code === (gstin.length >= 2 ? gstin.slice(0, 2) : stateCode))
  const save = useMutation({ mutationFn: () => updateGstProfile(actor, { gstScheme: scheme, gstin: orNull(gstin), stateCode: orNull(stateCode), pan: orNull(pan) }), onSuccess: saved })
  return (
    <Card>
      <Title>GST</Title>
      <Segmented
        options={[
          { value: 'unregistered', label: t('Not registered') },
          { value: 'regular', label: t('Regular') },
          { value: 'composition', label: t('Composition') },
        ]}
        value={scheme}
        onChange={(value) => edits && setScheme(value)}
      />
      <Muted>{scheme === 'regular' ? t('Bills are tax invoices with GST.') : t('Bills are bills of supply, without GST.')}</Muted>
      <Field label="GSTIN" value={gstin} onChangeText={(v) => setGstin(v.toUpperCase())} editable={edits} autoCapitalize="characters" maxLength={15} />
      <Field label={t('State code')} value={stateCode} onChangeText={setStateCode} editable={edits} keyboardType="number-pad" maxLength={2} hint={state ? state.name : t('Two numbers, e.g. 36 for Telangana. Taken from the GSTIN when there is one.')} />
      <Field label="PAN" value={pan} onChangeText={(v) => setPan(v.toUpperCase())} editable={edits} autoCapitalize="characters" maxLength={10} />
      <ErrorBox message={save.error ? t(messageOf(save.error)) : null} />
            {edits && <Button label={t('Save GST')} busy={save.isPending} onPress={() => save.mutate()} />}
    </Card>
  )
}

function SalesCard({ settings }: { settings: SalesSettings }) {
  const t = useT()
  const { session, actor } = useActor()
  const saved = useSaved()
  const edits = session.can({ permission: 'settings.manage' })
  const [values, setValues] = useState(settings)
  const [limit, setLimit] = useState(String(settings.discountLimitPercent))
  const save = useMutation({ mutationFn: () => updateSalesSettings(actor, { ...values, discountLimitPercent: Number(limit) }), onSuccess: saved })
  return (
    <Card>
      <Title>{t('Billing')}</Title>
      <SwitchRow label={t('Round off the bill total')} value={values.roundOff} disabled={!edits} onChange={(roundOff) => setValues((v) => ({ ...v, roundOff }))} />
      <SwitchRow label={t('Cashiers may change the price')} hint={t('When off, only people allowed to override prices can change them.')} value={values.allowPriceEdit} disabled={!edits} onChange={(allowPriceEdit) => setValues((v) => ({ ...v, allowPriceEdit }))} />
      <Field label={t('Highest discount without permission (%)')} value={limit} onChangeText={setLimit} editable={edits} keyboardType="decimal-pad" />
      <Field label={t('UPI ID (optional)')} value={asText(values.upiId)} onChangeText={(upiId) => setValues((v) => ({ ...v, upiId }))} editable={edits} autoCapitalize="none" hint={t('The payment screen shows a UPI QR code for it, e.g. shop@okhdfcbank.')} />
      <Field label={t('Name for UPI (optional)')} value={asText(values.upiPayeeName)} onChangeText={(upiPayeeName) => setValues((v) => ({ ...v, upiPayeeName }))} editable={edits} />
      <Field label={t('Last line of WhatsApp messages (optional)')} value={asText(values.whatsAppFooter)} onChangeText={(whatsAppFooter) => setValues((v) => ({ ...v, whatsAppFooter }))} editable={edits} multiline />
      <ErrorBox message={save.error ? t(messageOf(save.error)) : null} />
            {edits && <Button label={t('Save billing settings')} busy={save.isPending} onPress={() => save.mutate()} />}
    </Card>
  )
}

function StockCard({ allowNegative }: { allowNegative: boolean }) {
  const t = useT()
  const { session, actor } = useActor()
  const saved = useSaved()
  const edits = session.can({ permission: 'settings.manage' })
  const save = useMutation({ mutationFn: (value: boolean) => updateInventorySettings(actor, { allowNegativeStock: value }), onSuccess: saved })
  return (
    <Card>
      <Title>{t('Stock')}</Title>
      <SwitchRow
        label={t('Allow selling without stock')}
        hint={t('When on, a bill can take stock below zero. Fix the stock later with Record stock.')}
        value={save.variables ?? allowNegative}
        disabled={!edits || save.isPending}
        onChange={(value) => save.mutate(value)}
      />
      <ErrorBox message={save.error ? t(messageOf(save.error)) : null} />
    </Card>
  )
}

const styles = sheet(() => ({
  flex: { flex: 1 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.xs },
  switchLabel: { fontSize: font.body, color: colors.text },
}))
