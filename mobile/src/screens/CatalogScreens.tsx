import { GST_RATES, type CategoryView, type ProductDetail, type SaveProductRequest, type UnitView } from '@ims/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Switch, Text, View } from 'react-native'
import { useAuth } from '../authContext'
import { fieldErrorsOf, messageOf } from '../errors'
import { useT } from '../i18n'
import type { RootScreenProps } from '../navigation'
import { api } from '../session'
import { colors, font, sheet, space } from '../theme'
import { showToast } from '../toastStore'
import { Button, Card, Chips, ErrorBox, Field, ListItem, Loading, Muted, Screen, Segmented, Title } from '../ui'
import { NewUnitCard, PictureCard } from './ProductExtras'

/**
 * Categories and changing a product, on the phone (design 06 §6.7). The same screens work online (server) and in the
 * phone-only shop: both answer the same /api/v1 paths, and the permissions come from useAuth either way.
 */

const orNull = (value: string) => value.trim() || null

function SwitchRow({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }) {
  return (
    <View style={styles.switchRow}>
      <Text style={[styles.switchLabel, styles.flex]}>{label}</Text>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: colors.primary }} />
    </View>
  )
}

// ---- Categories ----

/**
 * The categories (the tabs of the billing screen): add one, rename it, put it inside another, or stop using it.
 * Opened from Add product (`add`), it starts on a new category and goes back once it is saved.
 */
export function CategoriesScreen({ route, navigation }: RootScreenProps<'Categories'>) {
  const t = useT()
  const { can } = useAuth()
  const queryClient = useQueryClient()
  const manages = can({ feature: 'PRODUCTS', permission: 'categories.manage' })
  const fromAddProduct = !!route.params?.add && manages
  const categories = useQuery({ queryKey: ['mobile-categories'], queryFn: () => api.getJson<CategoryView[]>('/api/v1/categories') })
  const [editing, setEditing] = useState<CategoryView | 'new' | null>(fromAddProduct ? 'new' : null)
  const [name, setName] = useState('')
  const [parentId, setParentId] = useState('')
  const [active, setActive] = useState(true)
  const save = useMutation({
    mutationFn: () => {
      const body = { name, parentId: parentId || null, isActive: active }
      return editing && editing !== 'new' ? api.send<CategoryView>('PUT', `/api/v1/categories/${editing.id}`, body) : api.send<CategoryView>('POST', '/api/v1/categories', body)
    },
    onSuccess: () => {
      setEditing(null)
      showToast(t('Saved.'))
      void queryClient.invalidateQueries({ queryKey: ['mobile-categories'] })
      void queryClient.invalidateQueries({ queryKey: ['mobile-products'] })
      void queryClient.invalidateQueries({ queryKey: ['sales'] })
      if (fromAddProduct) navigation.goBack()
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
          <Button label={t('Cancel')} variant="outline" onPress={() => (fromAddProduct ? navigation.goBack() : setEditing(null))} />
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

/**
 * Change a product's name, prices, GST, category, minimum stock and whether it is sold. Nothing is ever deleted. More
 * units, barcodes and batches stay as they are (they are changed on the website).
 */
export function EditProductScreen({ route, navigation }: RootScreenProps<'EditProduct'>) {
  const { productId } = route.params
  const product = useQuery({ queryKey: ['mobile-product', productId], queryFn: () => api.getJson<ProductDetail>(`/api/v1/products/${productId}`) })
  if (product.isPending) return <Loading />
  if (!product.data) return <Screen><ErrorBox message={messageOf(product.error)} /></Screen>
  return <EditProduct product={product.data} onDone={() => navigation.goBack()} />
}

function EditProduct({ product, onDone }: { product: ProductDetail; onDone: () => void }) {
  const t = useT()
  const { can } = useAuth()
  const queryClient = useQueryClient()
  const seesCost = can({ permission: 'products.cost.view' })
  const categories = useQuery({ queryKey: ['mobile-categories'], queryFn: () => api.getJson<CategoryView[]>('/api/v1/categories') })
  const units = useQuery({ queryKey: ['mobile-units'], queryFn: () => api.getJson<UnitView[]>('/api/v1/units'), staleTime: 5 * 60_000 })
  const addsUnits = can({ feature: 'PRODUCTS', permission: 'units.manage' })
  const [unitId, setUnitId] = useState(product.baseUnitId)
  const [newUnit, setNewUnit] = useState(false)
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
        baseUnitId: unitId,
        sellingPrice: amount(values.sellingPrice) ?? Number.NaN,
        mrp: amount(values.mrp),
        minSellingPrice: amount(values.minSellingPrice),
        purchasePrice: seesCost ? (amount(values.purchasePrice) ?? 0) : undefined,
        priceIncludesTax: includesTax === 'yes',
        gstRate: Number(gstRate),
        hsnCode: orNull(values.hsnCode),
        minStockLevel: amount(values.minStockLevel),
        priorityOrder: amount(values.priorityOrder),
        // Kept as they are (the server needs them; units and barcodes are left out, so they stay too).
        maxStockLevel: product.maxStockLevel,
        trackingMode: product.trackingMode,
        trackExpiry: product.trackExpiry,
        version: product.version,
      }
      return api.send<ProductDetail>('PUT', `/api/v1/products/${product.id}`, body)
    },
    onSuccess: () => {
      showToast(t('Saved.'))
      refresh()
      onDone()
    },
  })
  const status = useMutation({
    mutationFn: (next: ProductDetail['status']) => api.send<ProductDetail>('POST', `/api/v1/products/${product.id}/status`, { status: next }),
    onSuccess: () => {
      refresh()
      onDone()
    },
  })
  const errors = fieldErrorsOf(save.error)
  const active = (categories.data ?? []).filter((c) => c.isActive || c.id === categoryId)
  const unitChoices = (units.data ?? []).filter((u) => u.isActive || u.id === unitId)

  return (
    <Screen>
      <PictureCard product={product} onChanged={refresh} />
      <Card>
        <Muted>{product.sku}</Muted>
        <Field label={t('Name')} value={values.name} onChangeText={set('name')} error={errors.name} maxLength={200} />
        <Field label={t('Brand (optional)')} value={values.brand} onChangeText={set('brand')} maxLength={100} />
        <Field label={t('Model (optional)')} value={values.model} onChangeText={set('model')} maxLength={100} />
        {active.length > 0 && <Chips label={t('Category')} options={[{ value: '', label: t('None') }, ...active.map((c) => ({ value: c.id, label: c.name }))]} value={categoryId} onChange={setCategoryId} />}
        {unitChoices.length > 0 && <Chips label={t('Unit')} options={unitChoices.map((u) => ({ value: u.id, label: u.code }))} value={unitId} onChange={setUnitId} />}
        {unitId !== product.baseUnitId ? <Muted>{t('The unit can change only while the product has no stock recorded.')}</Muted> : null}
        <ErrorBox message={errors.baseUnitId ?? null} />
        {addsUnits && !newUnit ? <Button label={t('+ New unit')} variant="outline" onPress={() => setNewUnit(true)} /> : null}
      </Card>
      {newUnit ? (
        <NewUnitCard
          onCreated={(unit) => {
            setUnitId(unit.id)
            setNewUnit(false)
          }}
          onCancel={() => setNewUnit(false)}
        />
      ) : null}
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

const styles = sheet(() => ({
  flex: { flex: 1 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.xs },
  switchLabel: { fontSize: font.body, color: colors.text },
}))
