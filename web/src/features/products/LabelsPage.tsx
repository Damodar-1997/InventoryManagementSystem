import type { ProductLookupItem } from '@ims/shared'
import { useQuery } from '@tanstack/react-query'
import { Minus, Plus, Printer, Search, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { EmptyState, PageHeader } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox, Field, Input, Select } from '@/components/ui/form'
import { api, errorMessage } from '@/lib/api'
import { cn } from '@/lib/utils'
import { formatMoney } from './queries'
import { barcodeKind, renderBarcode } from './barcodeImage'

interface LabelItem {
  product: ProductLookupItem
  copies: number
}

type LabelKind = 'barcode' | 'qr'
type LabelSize = 'small' | 'medium' | 'a4'

const sizes: Record<LabelSize, { label: string; className: string }> = {
  small: { label: 'Small roll label, 38 × 25 mm', className: 'w-[38mm] h-[25mm] text-[7pt]' },
  medium: { label: 'Roll label, 50 × 25 mm', className: 'w-[50mm] h-[25mm] text-[8pt]' },
  a4: { label: 'A4 sheet, 3 × 8 labels (70 × 37 mm)', className: 'w-[70mm] h-[37mm] text-[9pt]' },
}

/** Barcode and QR labels for shelves and loose goods, printed from the browser (no label software needed). */
export function LabelsPage() {
  const [search, setSearch] = useState('')
  const [items, setItems] = useState<LabelItem[]>([])
  const [kind, setKind] = useState<LabelKind>('barcode')
  const [size, setSize] = useState<LabelSize>('medium')
  const [showPrice, setShowPrice] = useState(true)
  const term = search.trim()
  const lookup = useQuery({
    queryKey: ['products', 'lookup', term],
    queryFn: () => api.getJson<ProductLookupItem[]>(`/api/v1/products/lookup?q=${encodeURIComponent(term)}`),
    enabled: term.length >= 2,
    placeholderData: (previous) => previous,
  })

  const add = (product: ProductLookupItem) => {
    setItems((current) =>
      current.some((item) => item.product.id === product.id)
        ? current.map((item) => (item.product.id === product.id ? { ...item, copies: item.copies + 1 } : item))
        : [...current, { product, copies: 1 }],
    )
    setSearch('')
  }
  const setCopies = (id: string, copies: number) =>
    setItems((current) => current.map((item) => (item.product.id === id ? { ...item, copies: Math.max(1, Math.min(500, copies)) } : item)))
  const total = items.reduce((sum, item) => sum + item.copies, 0)

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div className="print:hidden space-y-4">
        <PageHeader
          title="Print labels"
          description={
            <Link to="/products" className="text-primary hover:underline">
              ← Back to products
            </Link>
          }
          actions={
            <Button disabled={total === 0} onClick={() => window.print()}>
              <Printer aria-hidden /> Print {total > 0 ? `${total} ${total === 1 ? 'label' : 'labels'}` : ''}
            </Button>
          }
        />
        <div className="grid gap-4 md:grid-cols-[1fr_18rem]">
          <Card>
            <CardHeader>
              <CardTitle>Products</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="relative">
                <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" aria-hidden />
                <Input
                  aria-label="Find a product"
                  placeholder="Name, SKU or scan a barcode"
                  className="pl-9"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  onKeyDown={(event) => {
                    // A scanner types the code and presses Enter: add the exact match straight away.
                    if (event.key === 'Enter' && lookup.data?.[0]?.matchedBarcode) add(lookup.data[0])
                  }}
                  autoFocus
                />
              </div>
              {term.length >= 2 && lookup.data && (
                <ul className="divide-y rounded-md border" aria-label="Matching products">
                  {lookup.data.length === 0 && <li className="p-2 text-sm text-muted-foreground">No active product matches.</li>}
                  {lookup.data.map((product) => (
                    <li key={product.id}>
                      <button type="button" className="flex w-full items-center justify-between gap-2 p-2 text-left text-sm hover:bg-accent" onClick={() => add(product)}>
                        <span>
                          <span className="font-medium">{product.name}</span> <span className="font-mono text-xs text-muted-foreground">{product.sku}</span>
                        </span>
                        <Plus className="size-4 shrink-0" aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {lookup.error && <Alert variant="error">{errorMessage(lookup.error)}</Alert>}
              {items.length === 0 ? (
                <EmptyState>Find products above and add them to the sheet.</EmptyState>
              ) : (
                <ul className="divide-y rounded-md border">
                  {items.map(({ product, copies }) => (
                    <li key={product.id} className="flex items-center gap-2 p-2 text-sm">
                      <span className="min-w-0 flex-1 truncate">
                        {product.name} <span className="font-mono text-xs text-muted-foreground">{product.primaryBarcode ?? product.sku}</span>
                      </span>
                      <Button variant="ghost" size="icon" aria-label={`One fewer ${product.name}`} onClick={() => setCopies(product.id, copies - 1)}>
                        <Minus />
                      </Button>
                      <Input
                        aria-label={`Copies of ${product.name}`}
                        className="w-16 text-center"
                        inputMode="numeric"
                        value={copies}
                        onChange={(event) => setCopies(product.id, Number(event.target.value) || 1)}
                      />
                      <Button variant="ghost" size="icon" aria-label={`One more ${product.name}`} onClick={() => setCopies(product.id, copies + 1)}>
                        <Plus />
                      </Button>
                      <Button variant="ghost" size="icon" aria-label={`Remove ${product.name}`} onClick={() => setItems((current) => current.filter((item) => item.product.id !== product.id))}>
                        <Trash2 />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Label</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <Field label="Code">
                {(props) => (
                  <Select {...props} value={kind} onChange={(event) => setKind(event.target.value as LabelKind)}>
                    <option value="barcode">Barcode</option>
                    <option value="qr">QR code</option>
                  </Select>
                )}
              </Field>
              <Field label="Size" hint="Set the printer's paper size to match, margins to none, scale 100%.">
                {(props) => (
                  <Select {...props} value={size} onChange={(event) => setSize(event.target.value as LabelSize)}>
                    {Object.entries(sizes).map(([value, option]) => (
                      <option key={value} value={value}>
                        {option.label}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Checkbox label="Show the price" checked={showPrice} onChange={(event) => setShowPrice(event.target.checked)} />
              <p className="text-xs text-muted-foreground">Products without a barcode get a Code 128 barcode of their SKU.</p>
            </CardContent>
          </Card>
        </div>
        {items.length > 0 && <h2 className="text-sm font-medium text-muted-foreground">Preview</h2>}
      </div>
      <div id="label-sheet" className={cn('flex flex-wrap gap-[2mm] print:gap-0', size === 'a4' && 'print:w-[210mm]')}>
        {items.flatMap(({ product, copies }) =>
          Array.from({ length: copies }, (_, copy) => <Label key={`${product.id}-${copy}`} product={product} kind={kind} size={size} showPrice={showPrice} />),
        )}
      </div>
    </div>
  )
}

function Label({ product, kind, size, showPrice }: { product: ProductLookupItem; kind: LabelKind; size: LabelSize; showPrice: boolean }) {
  const code = product.primaryBarcode ?? product.sku
  const symbology = kind === 'qr' ? 'qr' : barcodeKind(code)
  const [image, setImage] = useState<string>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    renderBarcode(code, symbology)
      .then((url) => live && setImage(url))
      .catch(() => live && setFailed(true))
    return () => {
      live = false
    }
  }, [code, symbology])
  const price = product.mrp ?? product.sellingPrice

  return (
    <div className={cn('flex break-inside-avoid flex-col items-center justify-between overflow-hidden border border-dashed bg-white p-[1.5mm] text-black print:border-0', sizes[size].className, kind === 'qr' && 'flex-row gap-[2mm]')}>
      <div className={cn('w-full leading-tight', kind === 'qr' ? 'order-2 flex-1' : 'text-center')}>
        <div className="line-clamp-2 font-semibold">{product.name}</div>
        {showPrice && (
          <div>
            {product.mrp !== null ? 'MRP ' : ''}
            {formatMoney(price)}
            {product.mrp !== null && <span className="text-[0.8em]"> (incl. of all taxes)</span>}
          </div>
        )}
        {kind === 'qr' && <div className="font-mono text-[0.8em]">{code}</div>}
      </div>
      {failed ? (
        <span className="font-mono">{code}</span>
      ) : image ? (
        <img src={image} alt={`Barcode ${code}`} className={kind === 'qr' ? 'h-full max-h-[22mm] w-auto' : 'max-h-[60%] w-full object-contain'} />
      ) : (
        <span className="text-[0.8em] text-gray-500">…</span>
      )}
    </div>
  )
}
