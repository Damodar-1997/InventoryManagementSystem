import { type BarcodeSymbology, GST_RATES, type ProductDetail, type ProductStatus, type SaveProductRequest, type TrackingMode, type UnitView } from '@ims/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Archive, ArchiveRestore, ImagePlus, Plus, Power, RefreshCw, Trash2, Wand2 } from 'lucide-react'
import { type FormEvent, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { PageHeader, Spinner } from '@/components/common'
import { TakePhotoButton } from '@/components/camera'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { buttonVariants } from '@/components/ui/button-variants'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/form'
import { Tabs } from '@/components/ui/tabs'
import { AuditLogView } from '@/features/audit/AuditLogView'
import { ProductStockNote } from '@/features/inventory/ExpiryPage'
import { useCan } from '@/lib/access'
import { api, errorCode, errorMessage } from '@/lib/api'
import { text } from '@/lib/formData'
import { formatDateTime } from '@/lib/format'
import { shrinkPicture } from '@/lib/pictures'
import { categoryTree, fieldErrors, parseAmount, productKeys, statusLabels, useCategories, useProduct, useProductImage, useUnits } from './queries'

interface UnitRow {
  key: string
  unitId: string
  conversionFactor: string
  sellingPrice: string
  isDefaultSale: boolean
  isDefaultPurchase: boolean
}

interface BarcodeRow {
  key: string
  code: string
  unitId: string
  isPrimary: boolean
  symbology?: BarcodeSymbology
}

let rowKey = 0
const nextKey = () => `row-${++rowKey}`

const symbologyLabels: Record<BarcodeSymbology, string> = { ean13: 'EAN-13', ean8: 'EAN-8', upca: 'UPC-A', code128: 'Code 128', qr: 'QR' }

/** Create (/products/new) or edit (/products/:productId) a product. */
export function ProductEditorPage() {
  const { productId } = useParams()
  const product = useProduct(productId)
  const units = useUnits()
  const categories = useCategories()

  if ((productId && product.isPending) || units.isPending || categories.isPending) return <Spinner />
  const loadError = product.error ?? units.error ?? categories.error
  if (loadError) return <Alert variant="error">{errorMessage(loadError)}</Alert>

  // Re-mount the form when a new version arrives, so every field shows what was saved.
  return <ProductEditor key={product.data ? `${product.data.id}-${product.data.version}` : 'new'} product={product.data} units={units.data ?? []} />
}

function ProductEditor({ product, units }: { product: ProductDetail | undefined; units: UnitView[] }) {
  const { can, has } = useCan()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const categories = useCategories()
  const [tab, setTab] = useState('details')
  const canEdit = has('products.manage')
  const seesCost = has('products.cost.view')
  const barcodesOn = can({ feature: 'BARCODE' })
  const editsBarcodes = can({ feature: 'BARCODE', permission: 'barcodes.manage' })
  const batchesOn = can({ feature: 'BATCH_TRACKING' })
  const expiryOn = can({ feature: 'EXPIRY' })

  const activeUnits = units.filter((u) => u.isActive || u.id === product?.baseUnitId || product?.units.some((pu) => pu.unitId === u.id))
  const [baseUnitId, setBaseUnitId] = useState(product?.baseUnitId ?? units.find((u) => u.code === 'PCS')?.id ?? activeUnits[0]?.id ?? '')
  const [tracking, setTracking] = useState<TrackingMode>(product?.trackingMode ?? 'none')
  const [unitRows, setUnitRows] = useState<UnitRow[]>(
    () =>
      product?.units.map((u) => ({
        key: nextKey(),
        unitId: u.unitId,
        conversionFactor: String(u.conversionFactor),
        sellingPrice: u.sellingPrice === null ? '' : String(u.sellingPrice),
        isDefaultSale: u.isDefaultSale,
        isDefaultPurchase: u.isDefaultPurchase,
      })) ?? [],
  )
  const [barcodeRows, setBarcodeRows] = useState<BarcodeRow[]>(
    () => product?.barcodes.map((b) => ({ key: nextKey(), code: b.code, unitId: b.unitId ?? '', isPrimary: b.isPrimary, symbology: b.symbology })) ?? [],
  )
  const [localErrors, setLocalErrors] = useState<Record<string, string>>({})

  const onSaved = (saved: ProductDetail) => {
    queryClient.setQueryData(productKeys.detail(saved.id), saved)
    void queryClient.invalidateQueries({ queryKey: ['products', 'list'] })
    void queryClient.invalidateQueries({ queryKey: ['categories'] })
  }

  const save = useMutation({
    mutationFn: (body: SaveProductRequest) =>
      product ? api.send<ProductDetail>('PUT', `/api/v1/products/${product.id}`, body) : api.send<ProductDetail>('POST', '/api/v1/products', body),
    onSuccess: (saved) => {
      onSaved(saved)
      if (!product) navigate(`/products/${saved.id}`, { replace: true })
    },
  })
  const setStatus = useMutation({
    mutationFn: (status: ProductStatus) => api.send<ProductDetail>('POST', `/api/v1/products/${product!.id}/status`, { status }),
    onSuccess: onSaved,
  })
  const generate = useMutation({
    mutationFn: () => api.send<{ code: string }>('POST', '/api/v1/products/barcodes/generate'),
    onSuccess: ({ code }) => setBarcodeRows((rows) => [...rows, { key: nextKey(), code, unitId: '', isPrimary: rows.length === 0 }]),
  })

  const errors = { ...fieldErrors(save.error), ...localErrors }
  const conflict = errorCode(save.error) === 'concurrent_edit'
  const generalError = save.error && Object.keys(fieldErrors(save.error)).length === 0 && !conflict ? errorMessage(save.error) : undefined

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const problems: Record<string, string> = {}
    const amount = (name: string, label: string) => {
      const value = parseAmount(form.get(name))
      if (Number.isNaN(value)) problems[name] = `${label} must be a number.`
      return Number.isNaN(value) ? null : value
    }
    const wholeNumber = () => {
      const raw = String(form.get('priorityOrder') ?? '').trim()
      if (!raw) return null
      if (!/^\d{1,5}$/.test(raw)) {
        problems.priorityOrder = 'Priority order must be a whole number from 0 to 99999.'
        return null
      }
      return Number(raw)
    }
    const body: SaveProductRequest = {
      sku: text(form, 'sku'),
      name: text(form, 'name') ?? '',
      description: text(form, 'description'),
      categoryId: text(form, 'categoryId'),
      baseUnitId,
      sellingPrice: amount('sellingPrice', 'Selling price') ?? Number.NaN,
      minSellingPrice: amount('minSellingPrice', 'Minimum selling price'),
      mrp: amount('mrp', 'MRP'),
      priceIncludesTax: form.get('priceIncludesTax') === 'on',
      gstRate: Number(form.get('gstRate')),
      hsnCode: text(form, 'hsnCode'),
      minStockLevel: amount('minStockLevel', 'Minimum stock'),
      maxStockLevel: amount('maxStockLevel', 'Maximum stock'),
      trackingMode: tracking,
      trackExpiry: form.get('trackExpiry') === 'on',
      priorityOrder: wholeNumber(),
      brand: text(form, 'brand'),
      model: text(form, 'model'),
      units: unitRows.map((row) => {
        const factor = parseAmount(row.conversionFactor)
        const price = parseAmount(row.sellingPrice)
        if (factor === null || Number.isNaN(factor) || Number.isNaN(price)) problems.units = 'Each unit needs how many base units it holds, and a price that is a number.'
        return { unitId: row.unitId, conversionFactor: factor ?? 0, sellingPrice: Number.isNaN(price) ? null : price, isDefaultSale: row.isDefaultSale, isDefaultPurchase: row.isDefaultPurchase }
      }),
      // Left out = unchanged: users without these permissions cannot clear what they cannot see or edit.
      purchasePrice: seesCost ? (amount('purchasePrice', 'Purchase price') ?? 0) : undefined,
      barcodes: editsBarcodes
        ? barcodeRows.filter((row) => row.code.trim()).map((row) => ({ code: row.code.trim(), unitId: row.unitId || null, isPrimary: row.isPrimary, symbology: row.symbology === 'qr' ? 'qr' : null }))
        : undefined,
      version: product?.version,
    }
    if (body.sellingPrice === null || Number.isNaN(body.sellingPrice)) problems.sellingPrice ??= 'Enter the selling price.'
    setLocalErrors(problems)
    if (Object.keys(problems).length > 0) return
    save.mutate(body)
  }

  const reload = () => {
    if (product) void queryClient.invalidateQueries({ queryKey: productKeys.detail(product.id) })
  }

  const unitOptions = activeUnits.filter((u) => u.id !== baseUnitId)
  const baseUnit = units.find((u) => u.id === baseUnitId)
  const auditOn = can({ feature: 'AUDIT_LOGS', permission: 'audit.view' })

  const details = (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      {conflict && (
        <Alert variant="error">
          Someone else saved this product after you opened it. Reload to see their changes, then make yours again.{' '}
          <Button size="sm" variant="outline" onClick={reload} className="ml-2">
            <RefreshCw aria-hidden /> Reload
          </Button>
        </Alert>
      )}
      {generalError && <Alert variant="error">{generalError}</Alert>}
      {save.isSuccess && product && <Alert variant="success">Saved.</Alert>}
      <fieldset disabled={!canEdit || save.isPending} className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>Product</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Field label="Name" error={errors.name} className="sm:col-span-2">
              {(props) => <Input {...props} name="name" defaultValue={product?.name} required maxLength={200} />}
            </Field>
            <Field label="SKU / product code" hint={product ? undefined : 'Leave empty to number it automatically (P00001…).'} error={errors.sku}>
              {(props) => <Input {...props} name="sku" defaultValue={product?.sku} maxLength={50} className="font-mono uppercase" autoComplete="off" />}
            </Field>
            <Field label="Category" error={errors.categoryId}>
              {(props) => (
                <Select {...props} name="categoryId" defaultValue={product?.categoryId ?? ''}>
                  <option value="">No category</option>
                  {categoryTree(categories.data ?? [])
                    .filter(({ category }) => category.isActive || category.id === product?.categoryId)
                    .map(({ category, depth }) => (
                      <option key={category.id} value={category.id}>
                        {depth === 1 ? `\u00a0\u00a0\u00a0${category.name}` : category.name}
                      </option>
                    ))}
                </Select>
              )}
            </Field>
            <Field label="Brand" error={errors.brand} hint="Optional, e.g. Samsung.">
              {(props) => <Input {...props} name="brand" defaultValue={product?.brand ?? ''} maxLength={100} autoComplete="off" />}
            </Field>
            <Field label="Model" error={errors.model} hint="Optional, e.g. Galaxy S24.">
              {(props) => <Input {...props} name="model" defaultValue={product?.model ?? ''} maxLength={100} autoComplete="off" />}
            </Field>
            <Field label="Priority order" error={errors.priorityOrder} hint="Smaller numbers come first in the product pictures. Products with no number come first, then 1, 2, 3… Use a bigger number to move a product further down.">
              {(props) => <Input {...props} name="priorityOrder" inputMode="numeric" defaultValue={product?.priorityOrder ?? ''} autoComplete="off" />}
            </Field>
            <Field label="Description" error={errors.description} className="sm:col-span-2">
              {(props) => <Textarea {...props} name="description" defaultValue={product?.description ?? ''} maxLength={2000} />}
            </Field>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Price and GST</CardTitle>
            <CardDescription>Prices are per {baseUnit?.code ?? 'base unit'}.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-3">
            <Field label="Selling price (₹)" error={errors.sellingPrice}>
              {(props) => <Input {...props} name="sellingPrice" inputMode="decimal" defaultValue={product?.sellingPrice ?? ''} required />}
            </Field>
            <Field label="MRP (₹)" error={errors.mrp} hint="Printed maximum retail price.">
              {(props) => <Input {...props} name="mrp" inputMode="decimal" defaultValue={product?.mrp ?? ''} />}
            </Field>
            <Field label="Minimum selling price (₹)" error={errors.minSellingPrice} hint="Billing cannot go below this.">
              {(props) => <Input {...props} name="minSellingPrice" inputMode="decimal" defaultValue={product?.minSellingPrice ?? ''} />}
            </Field>
            {seesCost && (
              <Field label="Purchase price (₹)" error={errors.purchasePrice} hint="Only people who may see costs see this.">
                {(props) => <Input {...props} name="purchasePrice" inputMode="decimal" defaultValue={product?.purchasePrice ?? ''} />}
              </Field>
            )}
            <Field label="GST rate" error={errors.gstRate}>
              {(props) => (
                <Select {...props} name="gstRate" defaultValue={String(product?.gstRate ?? 18)}>
                  {GST_RATES.map((rate) => (
                    <option key={rate} value={rate}>
                      {rate}%
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="HSN / SAC code" error={errors.hsnCode} hint="4, 6 or 8 digits.">
              {(props) => <Input {...props} name="hsnCode" inputMode="numeric" defaultValue={product?.hsnCode ?? ''} maxLength={8} />}
            </Field>
            <Checkbox name="priceIncludesTax" defaultChecked={product?.priceIncludesTax ?? true} label="Selling price includes GST" className="sm:col-span-3" />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Units</CardTitle>
            <CardDescription>Stock is counted in the base unit. Add packs you buy or sell in, such as a box of 12.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Field label="Base unit" error={errors.baseUnitId} className="max-w-xs">
              {(props) => (
                <Select {...props} value={baseUnitId} onChange={(event) => setBaseUnitId(event.target.value)}>
                  {activeUnits.map((unit) => (
                    <option key={unit.id} value={unit.id}>
                      {unit.code} — {unit.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            {errors.units && <p className="text-xs text-danger">{errors.units}</p>}
            {unitRows.map((row, index) => (
              <div key={row.key} className="grid items-end gap-2 rounded-md border p-3 sm:grid-cols-[1fr_1fr_1fr_auto]">
                <Field label="Unit">
                  {(props) => (
                    <Select {...props} value={row.unitId} onChange={(event) => setUnitRows((rows) => rows.map((r, i) => (i === index ? { ...r, unitId: event.target.value } : r)))}>
                      <option value="" disabled>
                        Choose
                      </option>
                      {unitOptions.map((unit) => (
                        <option key={unit.id} value={unit.id}>
                          {unit.code} — {unit.name}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Field label={`${baseUnit?.code ?? 'Base units'} in one`}>
                  {(props) => (
                    <Input
                      {...props}
                      inputMode="decimal"
                      value={row.conversionFactor}
                      onChange={(event) => setUnitRows((rows) => rows.map((r, i) => (i === index ? { ...r, conversionFactor: event.target.value } : r)))}
                    />
                  )}
                </Field>
                <Field label="Pack price (₹)" hint="Empty = base price × quantity.">
                  {(props) => (
                    <Input
                      {...props}
                      inputMode="decimal"
                      value={row.sellingPrice}
                      onChange={(event) => setUnitRows((rows) => rows.map((r, i) => (i === index ? { ...r, sellingPrice: event.target.value } : r)))}
                    />
                  )}
                </Field>
                <Button variant="ghost" size="icon" aria-label="Remove this unit" onClick={() => setUnitRows((rows) => rows.filter((_, i) => i !== index))}>
                  <Trash2 />
                </Button>
                <div className="flex flex-wrap gap-4 sm:col-span-4">
                  <Checkbox
                    label="Default when selling"
                    checked={row.isDefaultSale}
                    onChange={(event) => setUnitRows((rows) => rows.map((r, i) => ({ ...r, isDefaultSale: i === index ? event.target.checked : false })))}
                  />
                  <Checkbox
                    label="Default when buying"
                    checked={row.isDefaultPurchase}
                    onChange={(event) => setUnitRows((rows) => rows.map((r, i) => ({ ...r, isDefaultPurchase: i === index ? event.target.checked : false })))}
                  />
                </div>
              </div>
            ))}
            <Button
              variant="outline"
              size="sm"
              disabled={unitOptions.length === 0}
              onClick={() => setUnitRows((rows) => [...rows, { key: nextKey(), unitId: '', conversionFactor: '', sellingPrice: '', isDefaultSale: false, isDefaultPurchase: false }])}
            >
              <Plus aria-hidden /> Add a pack unit
            </Button>
          </CardContent>
        </Card>

        {barcodesOn && (
          <Card>
            <CardHeader>
              <CardTitle>Barcodes</CardTitle>
              <CardDescription>
                The maker&apos;s barcode from the pack, or generate an in-store code for loose goods. {editsBarcodes ? '' : 'You can see barcodes but not change them.'}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {errors.barcodes && <p className="text-xs text-danger">{errors.barcodes}</p>}
              <fieldset disabled={!editsBarcodes} className="space-y-2">
                {barcodeRows.map((row, index) => (
                  <div key={row.key} className="grid items-end gap-2 sm:grid-cols-[2fr_1fr_auto_auto]">
                    <Field label={index === 0 ? 'Barcode' : `Barcode ${index + 1}`} hint={row.symbology ? symbologyLabels[row.symbology] : undefined}>
                      {(props) => (
                        <Input
                          {...props}
                          className="font-mono"
                          value={row.code}
                          maxLength={64}
                          onChange={(event) => setBarcodeRows((rows) => rows.map((r, i) => (i === index ? { ...r, code: event.target.value, symbology: undefined } : r)))}
                        />
                      )}
                    </Field>
                    <Field label="On">
                      {(props) => (
                        <Select {...props} value={row.unitId} onChange={(event) => setBarcodeRows((rows) => rows.map((r, i) => (i === index ? { ...r, unitId: event.target.value } : r)))}>
                          <option value="">{baseUnit?.code ?? 'Base unit'}</option>
                          {unitRows
                            .filter((u) => u.unitId)
                            .map((u) => (
                              <option key={u.key} value={u.unitId}>
                                {units.find((unit) => unit.id === u.unitId)?.code}
                              </option>
                            ))}
                        </Select>
                      )}
                    </Field>
                    <Checkbox
                      label="Primary"
                      className="pb-2"
                      checked={row.isPrimary}
                      onChange={() => setBarcodeRows((rows) => rows.map((r, i) => ({ ...r, isPrimary: i === index })))}
                    />
                    <Button variant="ghost" size="icon" aria-label="Remove this barcode" onClick={() => setBarcodeRows((rows) => rows.filter((_, i) => i !== index))}>
                      <Trash2 />
                    </Button>
                  </div>
                ))}
                {editsBarcodes && (
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" onClick={() => setBarcodeRows((rows) => [...rows, { key: nextKey(), code: '', unitId: '', isPrimary: rows.length === 0 }])}>
                      <Plus aria-hidden /> Add barcode
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => generate.mutate()} disabled={generate.isPending}>
                      <Wand2 aria-hidden /> Generate in-store code
                    </Button>
                  </div>
                )}
                {generate.error && <Alert variant="error">{errorMessage(generate.error)}</Alert>}
              </fieldset>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Stock</CardTitle>
            <CardDescription>
              <ProductStockNote productId={product?.id} />
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Field label={`Minimum stock (${baseUnit?.code ?? 'base unit'})`} error={errors.minStockLevel} hint="You are warned when stock falls to this.">
              {(props) => <Input {...props} name="minStockLevel" inputMode="decimal" defaultValue={product?.minStockLevel ?? ''} />}
            </Field>
            <Field label={`Maximum stock (${baseUnit?.code ?? 'base unit'})`} error={errors.maxStockLevel}>
              {(props) => <Input {...props} name="maxStockLevel" inputMode="decimal" defaultValue={product?.maxStockLevel ?? ''} />}
            </Field>
            <Field label="Tracking" error={errors.trackingMode} hint={batchesOn ? undefined : 'Batch tracking is not switched on for your business.'}>
              {(props) => (
                <Select {...props} value={tracking} onChange={(event) => setTracking(event.target.value as TrackingMode)}>
                  <option value="none">Simple: quantity only</option>
                  <option value="batch" disabled={!batchesOn && product?.trackingMode !== 'batch'}>
                    By batch
                  </option>
                  <option value="serial" disabled>
                    By serial number (coming later)
                  </option>
                </Select>
              )}
            </Field>
            <div className="space-y-1 self-end pb-2">
              <Checkbox
                name="trackExpiry"
                label="Track expiry dates"
                defaultChecked={product?.trackExpiry ?? false}
                disabled={tracking !== 'batch' || (!expiryOn && !product?.trackExpiry)}
              />
              {errors.trackExpiry && <p className="text-xs text-danger">{errors.trackExpiry}</p>}
              {!expiryOn && <p className="text-xs text-muted-foreground">Expiry tracking is not switched on for your business.</p>}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Suppliers</CardTitle>
            <CardDescription>Linking products to the suppliers you buy them from arrives with Purchases and Suppliers (roadmap phase 4).</CardDescription>
          </CardHeader>
        </Card>
      </fieldset>

      {canEdit && (
        <div className="flex justify-end gap-2">
          <Link to="/products" className={buttonVariants({ variant: 'outline' })}>
            Cancel
          </Link>
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? 'Saving…' : product ? 'Save changes' : 'Add product'}
          </Button>
        </div>
      )}
    </form>
  )

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PageHeader
        title={product ? product.name : 'Add product'}
        description={
          product ? (
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-mono">{product.sku}</span>
              <Badge variant={product.status === 'active' ? 'success' : product.status === 'inactive' ? 'warning' : 'neutral'}>{statusLabels[product.status]}</Badge>
              <span>Changed {formatDateTime(product.updatedAt ?? product.createdAt)}</span>
            </span>
          ) : (
            <Link to="/products" className="text-primary hover:underline">
              ← Back to products
            </Link>
          )
        }
        actions={product && canEdit && <StatusActions status={product.status} busy={setStatus.isPending} onChange={(status) => setStatus.mutate(status)} />}
      />
      {setStatus.error && <Alert variant="error">{errorMessage(setStatus.error)}</Alert>}
      {product && <ProductImage product={product} canEdit={canEdit} onSaved={onSaved} />}
      {product && auditOn ? (
        <Tabs
          label="Product sections"
          value={tab}
          onValueChange={setTab}
          items={[
            { value: 'details', label: 'Details', content: details },
            { value: 'history', label: 'History', content: <AuditLogView endpoint="/api/v1/audit-logs" scope={{ entityType: 'product', entityId: product.id }} /> },
          ]}
        />
      ) : (
        details
      )}
    </div>
  )
}

function StatusActions({ status, busy, onChange }: { status: ProductStatus; busy: boolean; onChange: (status: ProductStatus) => void }) {
  if (status === 'archived') {
    return (
      <Button variant="outline" disabled={busy} onClick={() => onChange('active')}>
        <ArchiveRestore aria-hidden /> Restore
      </Button>
    )
  }
  return (
    <>
      <Button variant="outline" disabled={busy} onClick={() => onChange(status === 'active' ? 'inactive' : 'active')}>
        <Power aria-hidden /> {status === 'active' ? 'Mark inactive' : 'Mark active'}
      </Button>
      <Button
        variant="outline"
        disabled={busy}
        onClick={() => {
          if (window.confirm('Archive this product? It disappears from lists and billing, but its history is kept and you can restore it.')) onChange('archived')
        }}
      >
        <Archive aria-hidden /> Archive
      </Button>
    </>
  )
}

function ProductImage({ product, canEdit, onSaved }: { product: ProductDetail; canEdit: boolean; onSaved: (product: ProductDetail) => void }) {
  const url = useProductImage(product.id, product.hasImage, product.version)
  const input = useRef<HTMLInputElement>(null)
  const upload = useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData()
      // Made small first (WebP, at most 1280 px), so it takes little room and a big phone photo still fits.
      form.append('file', await shrinkPicture(file))
      return api.upload<ProductDetail>('PUT', `/api/v1/products/${product.id}/image`, form)
    },
    onSuccess: onSaved,
  })
  const remove = useMutation({ mutationFn: () => api.send<ProductDetail>('DELETE', `/api/v1/products/${product.id}/image`), onSuccess: onSaved })
  const error = upload.error ?? remove.error

  return (
    <div className="flex items-center gap-4 rounded-lg border bg-card p-3">
      <div className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted">
        {url ? <img src={url} alt={product.name} className="size-full object-cover" /> : <ImagePlus className="size-6 text-muted-foreground" aria-hidden />}
      </div>
      <div className="min-w-0 flex-1 space-y-2 text-sm">
        <p className="text-muted-foreground">{product.hasImage ? 'Product picture.' : 'No picture yet.'} JPEG, PNG or WebP. Big pictures are made smaller before saving.</p>
        {error && <Alert variant="error">{errorMessage(error)}</Alert>}
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <input
              ref={input}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              aria-label="Choose a picture"
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (file) upload.mutate(file)
                event.target.value = ''
              }}
            />
            <Button variant="outline" size="sm" disabled={upload.isPending} onClick={() => input.current?.click()}>
              <ImagePlus aria-hidden /> {upload.isPending ? 'Uploading…' : product.hasImage ? 'Replace picture' : 'Add picture'}
            </Button>
            <TakePhotoButton disabled={upload.isPending} facing="environment" title={`Take a photo of ${product.name}`} onPhoto={(file) => upload.mutate(file)} />
            {product.hasImage && (
              <Button variant="ghost" size="sm" disabled={remove.isPending} onClick={() => remove.mutate()}>
                <Trash2 aria-hidden /> Remove
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
