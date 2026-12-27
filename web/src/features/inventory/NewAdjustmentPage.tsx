import type { AdjustmentLineRequest, AdjustmentType, AdjustmentView, BatchView, CreateAdjustmentRequest, ProductDetail, ProductLookupItem } from '@ims/shared'
import { toQuery } from '@ims/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Trash2 } from 'lucide-react'
import { type FormEvent, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { PageHeader } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, Input, Select, Textarea } from '@/components/ui/form'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { useCan } from '@/lib/access'
import { api, errorMessage } from '@/lib/api'
import { ProductThumb } from '../products/ProductThumb'
import { fieldErrors, parseAmount } from '../products/queries'
import { adjustmentPermission, adjustmentTypeHints, adjustmentTypeLabels, formatQty, inventoryKeys, shortages, today, useWarehouses, warehouseLabel } from './queries'
import { useDebounced } from './hooks'
import { ProductGrid } from './ProductGrid'
import { InventoryNav } from './StockPage'

type PostableType = Exclude<AdjustmentType, 'physical_count'>

interface LineDraft {
  key: string
  product: ProductDetail
  unitId: string
  quantity: string
  unitCost: string
  batchId: string
  batchNo: string
  expiryDate: string
}

const incoming = (type: PostableType) => type === 'opening' || type === 'stock_in'
const takesCost = incoming

/** Record opening stock, stock in or out, damage, expiry or a correction: one document, posted at once. */
export function NewAdjustmentPage() {
  const { can } = useCan()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [params] = useSearchParams()
  const warehouses = useWarehouses()
  const allowed = (Object.keys(adjustmentTypeHints) as PostableType[]).filter((t) => can({ permission: adjustmentPermission[t] }))
  const requested = params.get('type') as PostableType | null
  // Stock in is the everyday choice, so it comes first when the user may record it (a link can ask for another type).
  const fallback: PostableType = allowed.includes('stock_in') ? 'stock_in' : (allowed[0] ?? 'opening')
  const [type, setType] = useState<PostableType>(requested && allowed.includes(requested) ? requested : fallback)
  const [chosenWarehouse, setWarehouseId] = useState('')
  const warehouseId = chosenWarehouse || warehouses.data?.[0]?.id || ''
  // One id per form: pressing Post again after a timeout returns the document already posted instead of posting twice.
  const [requestId] = useState(() => crypto.randomUUID())
  const batchesOn = can({ feature: 'BATCH_TRACKING' })
  const expiryOn = can({ feature: 'EXPIRY' })
  const showCost = takesCost(type) && can({ permission: 'products.cost.view' })

  // Opened from a product (?product=): its line is there until the lines are edited.
  const productParam = params.get('product')
  const preset = useQuery({
    queryKey: ['products', 'detail', productParam ?? ''],
    queryFn: () => api.getJson<ProductDetail>(`/api/v1/products/${productParam}`),
    enabled: !!productParam,
  })
  const presetLines = useMemo(() => (preset.data ? [newLine(preset.data)] : []), [preset.data])
  const [editedLines, setEditedLines] = useState<LineDraft[] | null>(null)
  const lines = editedLines ?? presetLines
  const setLines = (next: (current: LineDraft[]) => LineDraft[]) => setEditedLines(next(lines))

  const post = useMutation({
    mutationFn: (body: CreateAdjustmentRequest) => api.send<AdjustmentView>('POST', '/api/v1/inventory/adjustments', body),
    onSuccess: (document) => {
      void queryClient.invalidateQueries({ queryKey: inventoryKeys.all })
      navigate(`/inventory/adjustments/${document.id}`, { replace: true })
    },
  })
  const errors = fieldErrors(post.error)
  const short = shortages(post.error)

  const addProduct = (product: ProductDetail) => setLines((current) => [...current, newLine(product)])
  const picked = useMemo(() => new Set(lines.map((line) => line.product.id)), [lines])
  // The search box text: the pictures show the products that match it.
  const [search, setSearch] = useState('')
  const change = (key: string, changes: Partial<LineDraft>) => setLines((current) => current.map((line) => (line.key === key ? { ...line, ...changes } : line)))

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const payload: AdjustmentLineRequest[] = lines.map((line) => {
      const batched = batchesOn && line.product.trackingMode === 'batch'
      return {
        productId: line.product.id,
        unitId: line.unitId || null,
        quantity: parseAmount(line.quantity) ?? Number.NaN,
        unitCost: showCost ? parseAmount(line.unitCost) : null,
        batchId: batched && line.batchId ? line.batchId : null,
        batchNo: batched && !line.batchId && line.batchNo.trim() ? line.batchNo.trim() : null,
        expiryDate: batched && incoming(type) && !line.batchId && line.expiryDate ? line.expiryDate : null,
      }
    })
    post.mutate({
      type,
      warehouseId,
      date: String(form.get('date') ?? '') || null,
      reason: String(form.get('reason') ?? '').trim() || null,
      requestId,
      lines: payload,
    })
  }

  if (allowed.length === 0) return <Alert variant="error">You do not have permission to record stock.</Alert>

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader title="Record stock" description={adjustmentTypeHints[type]} />
      <InventoryNav />
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Card>
          <CardContent className="grid gap-4 pt-6 sm:grid-cols-4">
            <Field label="Type" error={errors.type}>
              {(props) => (
                <Select {...props} value={type} onChange={(event) => setType(event.target.value as PostableType)}>
                  {allowed.map((t) => (
                    <option key={t} value={t}>
                      {adjustmentTypeLabels[t]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Warehouse" error={errors.warehouseId}>
              {(props) => (
                <Select {...props} value={warehouseId} onChange={(event) => setWarehouseId(event.target.value)}>
                  {(warehouses.data ?? []).map((w) => (
                    <option key={w.id} value={w.id}>
                      {warehouseLabel(w, warehouses.data ?? [])}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Date" error={errors.date}>
              {(props) => <Input {...props} name="date" type="date" max={today()} defaultValue={today()} />}
            </Field>
            <Field label={type === 'opening' || type === 'stock_in' ? 'Note (optional)' : 'Reason'} error={errors.reason} className="sm:col-span-4">
              {(props) => <Textarea {...props} name="reason" rows={2} maxLength={300} placeholder={type === 'damage' ? 'e.g. Dropped while unloading' : undefined} />}
            </Field>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Products</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <ProductPicker onPick={addProduct} showList={false} onSearch={setSearch} />
            <ProductGrid warehouseId={warehouseId} search={search} picked={picked} onPick={addProduct} />
            {errors.lines && <Alert variant="error">{errors.lines}</Alert>}
            {lines.length > 0 && (
              <Table>
                <THead>
                  <tr>
                    <TH>Product</TH>
                    <TH className="w-32">Quantity</TH>
                    <TH className="w-28">Unit</TH>
                    {showCost && <TH className="w-32">Cost per unit</TH>}
                    {batchesOn && <TH>Batch</TH>}
                    <TH className="w-10">
                      <span className="sr-only">Remove</span>
                    </TH>
                  </tr>
                </THead>
                <TBody>
                  {lines.map((line, index) => (
                    <LineRow
                      key={line.key}
                      line={line}
                      type={type}
                      warehouseId={warehouseId}
                      showCost={showCost}
                      batchesOn={batchesOn}
                      expiryOn={expiryOn}
                      errors={lineErrors(errors, index)}
                      onChange={(changes) => change(line.key, changes)}
                      onRemove={() => setLines((current) => current.filter((l) => l.key !== line.key))}
                    />
                  ))}
                </TBody>
              </Table>
            )}
          </CardContent>
        </Card>

        {post.error && (
          <Alert variant="error">
            {short.length > 0 ? (
              <>
                Not enough stock:
                <ul className="mt-1 list-disc pl-5">
                  {short.map((s) => {
                    const line = lines.find((l) => l.product.id === s.productId)
                    return (
                      <li key={`${s.productId}-${s.batchId ?? ''}`}>
                        {line?.product.name ?? 'A product'}: {formatQty(s.available)} available, {formatQty(s.requested)} asked for.
                      </li>
                    )
                  })}
                </ul>
              </>
            ) : (
              errorMessage(post.error)
            )}
          </Alert>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => navigate(-1)}>
            Back
          </Button>
          <Button type="submit" disabled={post.isPending || lines.length === 0 || !warehouseId}>
            {post.isPending ? 'Posting…' : `Post ${adjustmentTypeLabels[type].toLowerCase()}`}
          </Button>
        </div>
      </form>
    </div>
  )
}

function newLine(product: ProductDetail): LineDraft {
  return {
    key: crypto.randomUUID(),
    product,
    unitId: '',
    quantity: '',
    unitCost: product.purchasePrice === null ? '' : String(product.purchasePrice),
    batchId: '',
    batchNo: '',
    expiryDate: '',
  }
}

function lineErrors(errors: Record<string, string>, index: number): Record<string, string> {
  const prefix = `lines[${index}].`
  return Object.fromEntries(Object.entries(errors).filter(([key]) => key.startsWith(prefix)).map(([key, value]) => [key.slice(prefix.length), value]))
}

function LineRow({
  line,
  type,
  warehouseId,
  showCost,
  batchesOn,
  expiryOn,
  errors,
  onChange,
  onRemove,
}: {
  line: LineDraft
  type: PostableType
  warehouseId: string
  showCost: boolean
  batchesOn: boolean
  expiryOn: boolean
  errors: Record<string, string>
  onChange: (changes: Partial<LineDraft>) => void
  onRemove: () => void
}) {
  const batched = batchesOn && line.product.trackingMode === 'batch'
  const isIn = incoming(type)
  const batches = useQuery({
    queryKey: [...inventoryKeys.batches(line.product.id), warehouseId, !isIn],
    queryFn: () => api.getJson<BatchView[]>(`/api/v1/inventory/products/${line.product.id}/batches${toQuery({ warehouseId, inStock: !isIn || undefined })}`),
    enabled: batched && !!warehouseId,
  })
  const unit = line.product.units.find((u) => u.unitId === line.unitId)
  const quantity = parseAmount(line.quantity)
  const error = (name: string) => (errors[name] ? <p className="mt-1 text-xs text-danger">{errors[name]}</p> : null)

  return (
    <TR>
      <TD>
        <div className="flex items-center gap-3">
          <ProductThumb productId={line.product.id} imageId={line.product.imageId} name={line.product.name} />
          <div>
            <div className="font-medium">{line.product.name}</div>
            <div className="font-mono text-xs text-muted-foreground">{line.product.sku}</div>
          </div>
        </div>
        {error('productId')}
      </TD>
      <TD>
        <Input
          aria-label={`Quantity of ${line.product.name}`}
          inputMode="decimal"
          value={line.quantity}
          placeholder={type === 'correction' ? 'e.g. 5 or -5' : undefined}
          onChange={(event) => onChange({ quantity: event.target.value })}
          aria-invalid={!!errors.quantity}
        />
        {unit && quantity !== null && !Number.isNaN(quantity) && (
          <p className="mt-1 text-xs text-muted-foreground">= {formatQty(quantity * unit.conversionFactor, 3, line.product.baseUnitCode)}</p>
        )}
        {error('quantity')}
      </TD>
      <TD>
        <Select aria-label={`Unit of ${line.product.name}`} value={line.unitId} onChange={(event) => onChange({ unitId: event.target.value })}>
          <option value="">{line.product.baseUnitCode}</option>
          {line.product.units.map((u) => (
            <option key={u.unitId} value={u.unitId}>
              {u.unitCode} ({formatQty(u.conversionFactor)} {line.product.baseUnitCode})
            </option>
          ))}
        </Select>
        {error('unitId')}
      </TD>
      {showCost && (
        <TD>
          <Input aria-label={`Cost of ${line.product.name}`} inputMode="decimal" value={line.unitCost} onChange={(event) => onChange({ unitCost: event.target.value })} />
          <p className="mt-1 text-xs text-muted-foreground">per {unit?.unitCode ?? line.product.baseUnitCode}</p>
          {error('unitCost')}
        </TD>
      )}
      {batchesOn && (
        <TD>
          {!batched ? (
            <span className="text-xs text-muted-foreground">Not tracked by batch</span>
          ) : isIn ? (
            <div className="flex flex-wrap gap-2">
              <Input
                aria-label={`Batch number of ${line.product.name}`}
                className="w-32"
                placeholder="Batch no."
                list={`batches-${line.key}`}
                value={line.batchNo}
                onChange={(event) => onChange({ batchNo: event.target.value, batchId: '' })}
              />
              <datalist id={`batches-${line.key}`}>
                {(batches.data ?? []).map((b) => (
                  <option key={b.id} value={b.batchNo} />
                ))}
              </datalist>
              {expiryOn && line.product.trackExpiry && !(batches.data ?? []).some((b) => b.batchNo === line.batchNo.trim().toUpperCase()) && (
                <Input aria-label={`Expiry date of ${line.product.name}`} type="date" className="w-40" value={line.expiryDate} onChange={(event) => onChange({ expiryDate: event.target.value })} />
              )}
            </div>
          ) : (
            <Select aria-label={`Batch of ${line.product.name}`} value={line.batchId} onChange={(event) => onChange({ batchId: event.target.value })}>
              <option value="">Choose a batch</option>
              {(batches.data ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.batchNo} · {formatQty(b.onHand)} {line.product.baseUnitCode}
                  {b.expiryDate ? ` · exp ${b.expiryDate}` : ''}
                </option>
              ))}
            </Select>
          )}
          {error('batchId')}
          {error('batchNo')}
          {error('expiryDate')}
        </TD>
      )}
      <TD>
        <Button variant="ghost" size="sm" onClick={onRemove} aria-label={`Remove ${line.product.name}`}>
          <Trash2 aria-hidden />
        </Button>
      </TD>
    </TR>
  )
}

/** Search-as-you-type (or scan a barcode); choosing a product adds a line. */
/**
 * Search by any product field (name, SKU, brand, model, category…) or barcode; Enter takes an exact barcode match (a scanner). With showList false the matches are
 * not listed here: onSearch passes the text on, so the product pictures below show them instead.
 */
export function ProductPicker({ onPick, label = 'Add a product', showList = true, onSearch }: {
  onPick: (product: ProductDetail) => void
  label?: string
  showList?: boolean
  onSearch?: (text: string) => void
}) {
  const [search, setSearch] = useState('')
  const changeSearch = (text: string) => {
    setSearch(text)
    onSearch?.(text)
  }
  const q = useDebounced(search.trim())
  const results = useQuery({
    queryKey: ['products', 'lookup', q],
    queryFn: () => api.getJson<ProductLookupItem[]>(`/api/v1/products/lookup${toQuery({ q })}`),
    enabled: q.length > 0,
  })
  const [picking, setPicking] = useState(false)
  const pick = async (item: ProductLookupItem) => {
    setPicking(true)
    try {
      onPick(await api.getJson<ProductDetail>(`/api/v1/products/${item.id}`))
      changeSearch('')
    } finally {
      setPicking(false)
    }
  }
  const items = useMemo(() => (q ? (results.data ?? []) : []), [q, results.data])

  return (
    <div className="relative">
      <Input
        aria-label={label}
        placeholder="Search by name, SKU, brand, model, category… or scan a barcode"
        value={search}
        disabled={picking}
        onChange={(event) => changeSearch(event.target.value)}
        onKeyDown={(event) => {
          // A scanner types the code and presses Enter: take the exact barcode match at once.
          if (event.key === 'Enter') {
            event.preventDefault()
            const exact = items.find((i) => i.matchedBarcode) ?? (items.length === 1 ? items[0] : undefined)
            if (exact) void pick(exact)
          }
        }}
      />
      {showList && items.length > 0 && (
        <ul role="listbox" aria-label="Matching products" className="absolute z-10 mt-1 max-h-72 w-full overflow-auto rounded-md border bg-card shadow-lg">
          {items.map((item) => (
            <li key={item.id} role="option" aria-selected={false}>
              <button type="button" className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-muted" onClick={() => void pick(item)}>
                <span className="flex items-center gap-3">
                  <ProductThumb productId={item.id} imageId={item.imageId} name={item.name} />
                  <span>
                    {item.name} <span className="font-mono text-xs text-muted-foreground">{item.sku}</span>
                  </span>
                </span>
                <span className="text-xs text-muted-foreground">per {item.baseUnitCode}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {showList && q && results.isSuccess && items.length === 0 && <p className="mt-1 text-sm text-muted-foreground">No active product matches.</p>}
    </div>
  )
}
