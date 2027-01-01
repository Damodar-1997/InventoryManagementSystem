import { type CategoryView, GST_RATES, type ProductDetail, type SaveProductRequest, type UnitView } from '@ims/shared'
import { StackActions, useNavigation } from '@react-navigation/native'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Image } from 'expo-image'
import { useState } from 'react'
import { Alert, View } from 'react-native'
import { useAuth } from '../authContext'
import { fieldErrorsOf, loadErrorOf, messageOf } from '../errors'
import { useT } from '../i18n'
import { useOnline } from '../offline/network'
import { pickPicture, type PictureSource, uploadPicture } from '../pictures'
import { setScanHandler } from '../scan'
import { api } from '../session'
import { allowedStockChanges } from '../stock'
import { colors, radius, sheet, space } from '../theme'
import { showToast } from '../toastStore'
import { Button, Card, Chips, ErrorBox, Field, Loading, Muted, Notice, Screen, Segmented, Title } from '../ui'
import { NewUnitCard } from './ProductExtras'

/** The boxes of this form, so a server message for one of them shows under it (others show at the top). */
const formFields = ['name', 'sku', 'brand', 'model', 'categoryId', 'baseUnitId', 'sellingPrice', 'mrp', 'purchasePrice', 'gstRate', 'barcode', 'priorityOrder', 'minStockLevel', 'description'] as const
type FormField = (typeof formFields)[number]

/** A typed amount: null when empty, NaN when it is not a number. */
function amount(text: string): number | null {
  const clean = text.replace(/,/g, '').trim()
  return clean === '' ? null : Number(clean)
}

/** "Parent › Child" for a sub-category. */
function categoryLabel(category: CategoryView, all: CategoryView[]) {
  const parent = category.parentId ? all.find((c) => c.id === category.parentId) : undefined
  return parent ? `${parent.name} › ${category.name}` : category.name
}

/**
 * Add a product from the phone: the everyday boxes of the web form, a picture from the camera or the phone's photos,
 * and a barcode typed or scanned. Needs the internet: the server checks and numbers the product. More boxes (more
 * units, batches, serial numbers) are on the web.
 */
export function AddProductScreen() {
  const navigation = useNavigation()
  const queryClient = useQueryClient()
  const online = useOnline()
  const { can } = useAuth()
  const seesCost = can({ permission: 'products.cost.view' })
  const editsBarcodes = can({ feature: 'BARCODE', permission: 'barcodes.manage' })
  const recordsStock = allowedStockChanges(can).length > 0

  const categories = useQuery({ queryKey: ['mobile-categories'], queryFn: () => api.getJson<CategoryView[]>('/api/v1/categories'), staleTime: 5 * 60_000 })
  const units = useQuery({ queryKey: ['mobile-units'], queryFn: () => api.getJson<UnitView[]>('/api/v1/units'), staleTime: 5 * 60_000 })

  const [values, setValues] = useState<Record<FormField, string>>({
    name: '', sku: '', brand: '', model: '', categoryId: '', baseUnitId: '', sellingPrice: '', mrp: '', purchasePrice: '', gstRate: '18', barcode: '', priorityOrder: '', minStockLevel: '', description: '',
  })
  const t = useT()
  const [newUnit, setNewUnit] = useState(false)
  const [includesTax, setIncludesTax] = useState<'yes' | 'no'>('yes')
  const [picture, setPicture] = useState<string | null>(null)
  const [pictureError, setPictureError] = useState<string | null>(null)
  const [localErrors, setLocalErrors] = useState<Partial<Record<FormField, string>>>({})
  const set = (field: FormField) => (text: string) => setValues((current) => ({ ...current, [field]: text }))

  const activeUnits = (units.data ?? []).filter((u) => u.isActive)
  // Pieces when the business has them, as on the web.
  const unitId = values.baseUnitId || activeUnits.find((u) => u.code === 'PCS')?.id || activeUnits[0]?.id || ''
  const activeCategories = (categories.data ?? []).filter((c) => c.isActive)

  const save = useMutation({
    mutationFn: async (body: SaveProductRequest) => {
      const product = await api.send<ProductDetail>('POST', '/api/v1/products', body)
      // The product is saved first; a picture that cannot be sent does not lose it.
      let pictureFailed: string | null = null
      if (picture) {
        try {
          await uploadPicture(product.id, picture)
        } catch (error) {
          pictureFailed = messageOf(error)
        }
      }
      return { product, pictureFailed }
    },
    onSuccess: ({ product, pictureFailed }) => {
      void queryClient.invalidateQueries({ queryKey: ['mobile-products'] })
      void queryClient.invalidateQueries({ queryKey: ['mobile-stock-grid'] })
      const message = pictureFailed ? `${product.name} is saved as ${product.sku}, but the picture was not sent: ${pictureFailed}` : `${product.name} is saved as ${product.sku}.`
      const open = () => navigation.dispatch(StackActions.replace('Product', { productId: product.id, name: product.name }))
      // Nothing to choose and nothing went wrong: a short message, no pop-up to close.
      if (!recordsStock && !pictureFailed) {
        showToast(message)
        open()
        return
      }
      Alert.alert(
        'Product saved',
        recordsStock ? `${message}\n\nRecord its stock now?` : message,
        recordsStock
          ? [
              { text: 'Later', style: 'cancel', onPress: open },
              { text: 'Record stock', onPress: () => navigation.dispatch(StackActions.replace('RecordStock', { productId: product.id })) },
            ]
          : [{ text: 'OK', onPress: open }],
      )
    },
  })

  async function choosePicture(source: PictureSource) {
    setPictureError(null)
    try {
      const uri = await pickPicture(source)
      if (uri) setPicture(uri)
    } catch (error) {
      setPictureError(messageOf(error))
    }
  }

  function scanBarcode() {
    setScanHandler((code) => setValues((current) => ({ ...current, barcode: code })))
    navigation.navigate('Scan')
  }

  function submit() {
    const errors: Partial<Record<FormField, string>> = {}
    const numbers = { sellingPrice: amount(values.sellingPrice), mrp: amount(values.mrp), purchasePrice: amount(values.purchasePrice), priorityOrder: amount(values.priorityOrder), minStockLevel: amount(values.minStockLevel) }
    if (!values.name.trim()) errors.name = 'Enter the product name.'
    if (numbers.sellingPrice === null) errors.sellingPrice = 'Enter the selling price.'
    for (const [field, value] of Object.entries(numbers)) if (value !== null && Number.isNaN(value)) errors[field as FormField] = 'Enter a number.'
    if (numbers.priorityOrder !== null && !Number.isInteger(numbers.priorityOrder)) errors.priorityOrder ??= 'Enter a whole number.'
    setLocalErrors(errors)
    if (Object.keys(errors).length > 0) return

    const text = (field: FormField) => values[field].trim() || null
    const barcode = editsBarcodes ? text('barcode') : null
    save.mutate({
      name: values.name.trim(),
      sku: text('sku'),
      brand: text('brand'),
      model: text('model'),
      description: text('description'),
      categoryId: values.categoryId || null,
      baseUnitId: unitId,
      sellingPrice: numbers.sellingPrice!,
      mrp: numbers.mrp,
      purchasePrice: seesCost ? (numbers.purchasePrice ?? 0) : undefined,
      priceIncludesTax: includesTax === 'yes',
      gstRate: Number(values.gstRate),
      priorityOrder: numbers.priorityOrder,
      minStockLevel: numbers.minStockLevel,
      barcodes: barcode ? [{ code: barcode, isPrimary: true }] : [],
    })
  }

  if (categories.isPending || units.isPending) return <Loading />

  const serverErrors = fieldErrorsOf(save.error)
  const barcodeError = Object.entries(serverErrors).find(([key]) => key.startsWith('barcodes'))?.[1]
  const errorOf = (field: FormField) => localErrors[field] ?? (field === 'barcode' ? barcodeError : serverErrors[field])
  const shownByField = Object.keys(serverErrors).some((key) => (formFields as readonly string[]).includes(key) || key.startsWith('barcodes'))
  const topError = save.error ? (shownByField ? 'Check the boxes marked in red.' : messageOf(save.error)) : null

  return (
    <Screen>
      {!online && <Notice tone="warning" message="No internet. Adding a product needs the internet, so the server can check and number it." />}
      <ErrorBox message={loadErrorOf(categories.error) ?? loadErrorOf(units.error)} />

      <Card>
        <Title>Picture</Title>
        {picture ? <Image source={{ uri: picture }} contentFit="contain" style={styles.picture} accessibilityLabel="The chosen picture" /> : <Muted>Optional. A picture helps find the product on the bill.</Muted>}
        <View style={styles.row}>
          <Button label="Take photo" variant="outline" style={styles.flex} onPress={() => void choosePicture('camera')} />
          <Button label="Choose photo" variant="outline" style={styles.flex} onPress={() => void choosePicture('library')} />
        </View>
        {picture && <Button label="Remove picture" variant="outline" onPress={() => setPicture(null)} />}
        <ErrorBox message={pictureError} />
      </Card>

      <Card>
        <Title>Product</Title>
        <Field label="Name" value={values.name} onChangeText={set('name')} error={errorOf('name')} maxLength={200} placeholder="e.g. Galaxy S24 128 GB" />
        <Field label="SKU (optional)" value={values.sku} onChangeText={set('sku')} error={errorOf('sku')} autoCapitalize="characters" autoCorrect={false} hint="Leave empty and the app makes one." />
        <Field label="Brand (optional)" value={values.brand} onChangeText={set('brand')} error={errorOf('brand')} maxLength={100} placeholder="e.g. Samsung" />
        <Field label="Model (optional)" value={values.model} onChangeText={set('model')} error={errorOf('model')} maxLength={100} placeholder="e.g. Galaxy S24" />
        {activeCategories.length > 0 && (
          <Chips
            label="Category"
            options={[{ value: '', label: 'None' }, ...activeCategories.map((c) => ({ value: c.id, label: categoryLabel(c, activeCategories) })).sort((a, b) => a.label.localeCompare(b.label))]}
            value={values.categoryId}
            onChange={set('categoryId')}
          />
        )}
        {/* A missing category is made here and the list above refreshes when it is saved. */}
        {can({ feature: 'PRODUCTS', permission: 'categories.manage' }) && online && (
          <Button label="+ New category" variant="outline" onPress={() => navigation.navigate('Categories', { add: true })} />
        )}
        {activeUnits.length > 1 && <Chips label={t('Unit')} options={activeUnits.map((u) => ({ value: u.id, label: u.code }))} value={unitId} onChange={set('baseUnitId')} />}
        <ErrorBox message={errorOf('categoryId') ?? errorOf('baseUnitId')} />
        {can({ feature: 'PRODUCTS', permission: 'units.manage' }) && online && !newUnit && <Button label={t('+ New unit')} variant="outline" onPress={() => setNewUnit(true)} />}
      </Card>
      {newUnit && (
        <NewUnitCard
          onCreated={(unit) => {
            setValues((current) => ({ ...current, baseUnitId: unit.id }))
            setNewUnit(false)
          }}
          onCancel={() => setNewUnit(false)}
        />
      )}

      <Card>
        <Title>Price and GST</Title>
        <Field label="Selling price (₹)" value={values.sellingPrice} onChangeText={set('sellingPrice')} error={errorOf('sellingPrice')} keyboardType="decimal-pad" />
        <Field label="MRP (₹, optional)" value={values.mrp} onChangeText={set('mrp')} error={errorOf('mrp')} keyboardType="decimal-pad" />
        {seesCost && <Field label="Purchase price (₹, optional)" value={values.purchasePrice} onChangeText={set('purchasePrice')} error={errorOf('purchasePrice')} keyboardType="decimal-pad" hint="Only people who may see costs see this." />}
        <Chips label="GST rate" options={GST_RATES.map((rate) => ({ value: String(rate), label: `${rate}%` }))} value={values.gstRate} onChange={set('gstRate')} />
        <Segmented
          options={[
            { value: 'yes', label: 'Price includes GST' },
            { value: 'no', label: 'GST added on top' },
          ]}
          value={includesTax}
          onChange={setIncludesTax}
        />
        <ErrorBox message={errorOf('gstRate')} />
      </Card>

      <Card>
        <Title>More (optional)</Title>
        {editsBarcodes && (
          <View style={styles.row}>
            <View style={styles.flex}>
              <Field label="Barcode" value={values.barcode} onChangeText={set('barcode')} error={errorOf('barcode')} autoCorrect={false} autoCapitalize="none" />
            </View>
            <Button label="Scan" variant="outline" style={styles.scan} onPress={scanBarcode} />
          </View>
        )}
        <Field label="Priority order" value={values.priorityOrder} onChangeText={set('priorityOrder')} error={errorOf('priorityOrder')} keyboardType="number-pad" hint="Smaller numbers show first in the pictures. Empty counts as 0." />
        <Field label="Minimum stock" value={values.minStockLevel} onChangeText={set('minStockLevel')} error={errorOf('minStockLevel')} keyboardType="decimal-pad" hint="The app warns when stock falls to this." />
        <Field label="Description" value={values.description} onChangeText={set('description')} error={errorOf('description')} multiline />
      </Card>

      <ErrorBox message={topError} />
      <Button label="Save product" busy={save.isPending} disabled={!online || !unitId} onPress={submit} />
      <Muted>Pack sizes (a box of 12), batches and serial numbers are set on the website.</Muted>
    </Screen>
  )
}

const styles = sheet(() => ({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm },
  scan: { minWidth: 80 },
  picture: { width: '100%', height: 220, borderRadius: radius.md, backgroundColor: colors.white },
}))
