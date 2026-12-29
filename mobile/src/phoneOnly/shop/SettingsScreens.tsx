import { GST_RATES, gstStates, type BusinessProfile, type CategoryView, type ProductDetail, type SalesSettings, type SaveProductRequest } from '@ims/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Switch, View, StyleSheet, Text } from 'react-native'
import { fieldErrorsOf, messageOf } from '../../errors'
import { useT } from '../../i18n'
import type { RootScreenProps } from '../../navigation'
import { api } from '../../session'
import { colors, font, space } from '../../theme'
import { Button, Card, Chips, ErrorBox, Field, ListItem, Loading, Muted, Notice, Screen, Segmented, Title } from '../../ui'
import { businessProfile, inventorySettings, salesSettings, updateBusinessProfile, updateGstProfile, updateInventorySettings, updateSalesSettings } from './admin'
import { useShopSession } from './sessionContext'

/** The shop's business details, GST, billing and stock settings (the website's Settings page), and its categories. */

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
  const queryClient = useQueryClient()
  const { session } = useActor()
  return () => {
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
      {save.isSuccess && <Notice tone="success" message={t('Saved.')} />}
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
      {save.isSuccess && <Notice tone="success" message={t('Saved.')} />}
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
      {save.isSuccess && <Notice tone="success" message={t('Saved.')} />}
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

// ---- Categories ----

export function ShopCategoriesScreen() {
  const t = useT()
  const { session } = useActor()
  const queryClient = useQueryClient()
  const categories = useQuery({ queryKey: ['mobile-categories'], queryFn: () => api.getJson<CategoryView[]>('/api/v1/categories') })
  const [editing, setEditing] = useState<CategoryView | 'new' | null>(null)
  const [name, setName] = useState('')
  const [parentId, setParentId] = useState('')
  const [active, setActive] = useState(true)
  const manages = session.can({ feature: 'PRODUCTS', permission: 'categories.manage' })
  const save = useMutation({
    mutationFn: () => {
      const body = { name, parentId: parentId || null, isActive: active }
      return editing && editing !== 'new' ? api.send<CategoryView>('PUT', `/api/v1/categories/${editing.id}`, body) : api.send<CategoryView>('POST', '/api/v1/categories', body)
    },
    onSuccess: () => {
      setEditing(null)
      void queryClient.invalidateQueries({ queryKey: ['mobile-categories'] })
      void queryClient.invalidateQueries({ queryKey: ['sales', 'setup'] })
    },
  })
  const open = (category: CategoryView | 'new') => {
    save.reset()
    setEditing(category)
    setName(category === 'new' ? '' : category.name)
    setParentId(category === 'new' ? '' : (category.parentId ?? ''))
    setActive(category === 'new' ? true : category.isActive)
  }
  const all = categories.data ?? []
  const mains = all.filter((c) => !c.parentId && (editing === 'new' || c.id !== editing?.id))
  const labelOf = (c: CategoryView) => {
    const parent = c.parentId ? all.find((p) => p.id === c.parentId) : undefined
    return parent ? `${parent.name} › ${c.name}` : c.name
  }

  if (categories.isPending) return <Loading />
  return (
    <Screen refreshing={categories.isRefetching} onRefresh={() => void categories.refetch()}>
      <ErrorBox message={categories.error ? messageOf(categories.error) : null} />
      {editing ? (
        <Card>
          <Title>{editing === 'new' ? t('New category') : t('Change category')}</Title>
          <Field label={t('Name')} value={name} onChangeText={setName} maxLength={100} error={fieldErrorsOf(save.error).name} />
          {mains.length > 0 && <Chips label={t('Inside')} options={[{ value: '', label: t('None (main category)') }, ...mains.map((c) => ({ value: c.id, label: c.name }))]} value={parentId} onChange={setParentId} />}
          <SwitchRow label={t('In use')} value={active} onChange={setActive} />
          <ErrorBox message={save.error && !fieldErrorsOf(save.error).name ? t(messageOf(save.error)) : null} />
          <Button label={t('Save category')} busy={save.isPending} disabled={!name.trim()} onPress={() => save.mutate()} />
          <Button label={t('Cancel')} variant="outline" onPress={() => setEditing(null)} />
        </Card>
      ) : (
        manages && <Button label={t('+ New category')} onPress={() => open('new')} />
      )}
      <Card>
        {all.length === 0 ? (
          <Muted>{t('No categories yet. Categories group products into tabs on the billing screen.')}</Muted>
        ) : (
          [...all]
            .sort((a, b) => labelOf(a).localeCompare(labelOf(b)))
            .map((c) => (
              <ListItem key={c.id} title={labelOf(c)} subtitle={`${t('{n} products', { n: c.productCount })}${c.isActive ? '' : ` · ${t('Not in use')}`}`} right={manages ? '›' : undefined} onPress={manages ? () => open(c) : undefined} />
            ))
        )}
      </Card>
    </Screen>
  )
}

// ---- Changing a product ----

const numberText = (value: number | null | undefined) => (value === null || value === undefined ? '' : String(value))
const amount = (text: string): number | null => {
  const clean = text.replace(/,/g, '').trim()
  return clean === '' ? null : Number(clean)
}

/** Change a product's name, prices, GST, minimum stock and whether it is sold. Nothing is ever deleted. */
export function ShopEditProductScreen({ route, navigation }: RootScreenProps<'ShopEditProduct'>) {
  const { productId } = route.params
  const product = useQuery({ queryKey: ['mobile-product', productId], queryFn: () => api.getJson<ProductDetail>(`/api/v1/products/${productId}`) })
  if (product.isPending) return <Loading />
  if (!product.data) return <Screen><ErrorBox message={messageOf(product.error)} /></Screen>
  return <EditProduct product={product.data} onDone={() => navigation.goBack()} />
}

function EditProduct({ product, onDone }: { product: ProductDetail; onDone: () => void }) {
  const t = useT()
  const { session } = useActor()
  const queryClient = useQueryClient()
  const seesCost = session.can({ permission: 'products.cost.view' })
  const categories = useQuery({ queryKey: ['mobile-categories'], queryFn: () => api.getJson<CategoryView[]>('/api/v1/categories') })
  const [values, setValues] = useState({
    name: product.name,
    brand: product.brand ?? '',
    model: product.model ?? '',
    sellingPrice: numberText(product.sellingPrice),
    mrp: numberText(product.mrp),
    minSellingPrice: numberText(product.minSellingPrice),
    purchasePrice: numberText(product.purchasePrice),
    hsnCode: product.hsnCode ?? '',
    minStockLevel: numberText(product.minStockLevel),
    priorityOrder: numberText(product.priorityOrder),
    description: product.description ?? '',
  })
  const [gstRate, setGstRate] = useState(String(product.gstRate))
  const [includesTax, setIncludesTax] = useState<'yes' | 'no'>(product.priceIncludesTax ? 'yes' : 'no')
  const [categoryId, setCategoryId] = useState(product.categoryId ?? '')
  const set = (key: keyof typeof values) => (text: string) => setValues((v) => ({ ...v, [key]: text }))
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['mobile-product', product.id] })
    void queryClient.invalidateQueries({ queryKey: ['mobile-products'] })
    void queryClient.invalidateQueries({ queryKey: ['mobile-stock-grid'] })
    void queryClient.invalidateQueries({ queryKey: ['sales'] })
  }
  const save = useMutation({
    mutationFn: () => {
      const body: SaveProductRequest = {
        sku: product.sku,
        name: values.name,
        brand: orNull(values.brand),
        model: orNull(values.model),
        description: orNull(values.description),
        categoryId: categoryId || null,
        baseUnitId: product.baseUnitId,
        sellingPrice: amount(values.sellingPrice) ?? Number.NaN,
        mrp: amount(values.mrp),
        minSellingPrice: amount(values.minSellingPrice),
        purchasePrice: seesCost ? (amount(values.purchasePrice) ?? 0) : undefined,
        priceIncludesTax: includesTax === 'yes',
        gstRate: Number(gstRate),
        hsnCode: orNull(values.hsnCode),
        minStockLevel: amount(values.minStockLevel),
        priorityOrder: amount(values.priorityOrder),
      }
      return api.send<ProductDetail>('PUT', `/api/v1/products/${product.id}`, body)
    },
    onSuccess: () => {
      refresh()
      onDone()
    },
  })
  const status = useMutation({
    mutationFn: (next: ProductDetail['status']) => api.send<ProductDetail>('PUT', `/api/v1/products/${product.id}/status`, { status: next }),
    onSuccess: () => {
      refresh()
      onDone()
    },
  })
  const errors = fieldErrorsOf(save.error)
  const active = (categories.data ?? []).filter((c) => c.isActive || c.id === categoryId)

  return (
    <Screen>
      <Card>
        <Muted>{product.sku}</Muted>
        <Field label={t('Name')} value={values.name} onChangeText={set('name')} error={errors.name} maxLength={200} />
        <Field label={t('Brand (optional)')} value={values.brand} onChangeText={set('brand')} maxLength={100} />
        <Field label={t('Model (optional)')} value={values.model} onChangeText={set('model')} maxLength={100} />
        {active.length > 0 && <Chips label={t('Category')} options={[{ value: '', label: t('None') }, ...active.map((c) => ({ value: c.id, label: c.name }))]} value={categoryId} onChange={setCategoryId} />}
      </Card>
      <Card>
        <Title>{t('Price and GST')}</Title>
        <Field label={t('Selling price (₹)')} value={values.sellingPrice} onChangeText={set('sellingPrice')} error={errors.sellingPrice} keyboardType="decimal-pad" />
        <Field label={t('MRP (₹, optional)')} value={values.mrp} onChangeText={set('mrp')} error={errors.mrp} keyboardType="decimal-pad" />
        <Field label={t('Lowest price allowed (₹, optional)')} value={values.minSellingPrice} onChangeText={set('minSellingPrice')} error={errors.minSellingPrice} keyboardType="decimal-pad" />
        {seesCost && <Field label={t('Purchase price (₹)')} value={values.purchasePrice} onChangeText={set('purchasePrice')} error={errors.purchasePrice} keyboardType="decimal-pad" />}
        <Chips label={t('GST rate')} options={GST_RATES.map((rate) => ({ value: String(rate), label: `${rate}%` }))} value={gstRate} onChange={setGstRate} />
        <Segmented
          options={[
            { value: 'yes', label: t('Price includes GST') },
            { value: 'no', label: t('GST added on top') },
          ]}
          value={includesTax}
          onChange={setIncludesTax}
        />
        <Field label={t('HSN code (optional)')} value={values.hsnCode} onChangeText={set('hsnCode')} error={errors.hsnCode} keyboardType="number-pad" maxLength={8} />
      </Card>
      <Card>
        <Field label={t('Minimum stock')} value={values.minStockLevel} onChangeText={set('minStockLevel')} error={errors.minStockLevel} keyboardType="decimal-pad" />
        <Field label={t('Priority order')} value={values.priorityOrder} onChangeText={set('priorityOrder')} error={errors.priorityOrder} keyboardType="number-pad" />
        <Field label={t('Description')} value={values.description} onChangeText={set('description')} multiline />
      </Card>
      <ErrorBox message={save.error && Object.keys(errors).length === 0 ? t(messageOf(save.error)) : status.error ? t(messageOf(status.error)) : null} />
      <Button label={t('Save product')} busy={save.isPending} onPress={() => save.mutate()} />
      {product.status === 'active' ? (
        <Button label={t('Stop selling this product')} variant="outline" busy={status.isPending} onPress={() => status.mutate('inactive')} />
      ) : (
        <Button label={t('Sell this product again')} variant="outline" busy={status.isPending} onPress={() => status.mutate('active')} />
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.xs },
  switchLabel: { fontSize: font.body, color: colors.text },
})
