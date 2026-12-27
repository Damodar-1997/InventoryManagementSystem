import type { PagedResult, ProductDetail, StockRow } from '@ims/shared'
import { toQuery } from '@ims/shared'
import { useInfiniteQuery } from '@tanstack/react-query'
import { Check, Plus } from 'lucide-react'
import { type ReactNode, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { api, errorMessage } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ProductInitials } from '../products/ProductThumb'
import { useCategories } from '../products/queries'
import { useInView, useProductThumbnail } from '../sales/queries'
import { useDebounced } from './hooks'
import { formatQty, inventoryKeys } from './queries'

/** Without a search only the first six show (in priority order); a search shows its matches, more on request. */
const firstCount = 6
const searchPageSize = 12

/**
 * Products as pictures, like the billing counter: category buttons on top, then a tile for each active product with
 * its stock in the chosen warehouse, in priority order (then by name). "+ Add" puts the product on the list below (the picture itself does nothing).
 * Without a search only the first six show; with one, the products that match it.
 */
export function ProductGrid({ warehouseId, search, picked, onPick }: {
  warehouseId: string
  search: string
  picked: ReadonlySet<string>
  onPick: (product: ProductDetail) => void
}) {
  const q = useDebounced(search.trim())
  const categories = useCategories()
  const [categoryId, setCategoryId] = useState('')
  const [adding, setAdding] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const params = { warehouseId, categoryId: categoryId || undefined, q: q || undefined, sort: 'priority', activeOnly: true, pageSize: q ? searchPageSize : firstCount }
  const products = useInfiniteQuery({
    queryKey: [...inventoryKeys.stock(params), 'grid'],
    queryFn: ({ pageParam }) => api.getJson<PagedResult<StockRow>>(`/api/v1/inventory/stock${toQuery({ ...params, page: pageParam })}`),
    initialPageParam: 1,
    // Only a search pages on: without one, six pictures are all there is.
    getNextPageParam: (last) => (q && last.page * last.pageSize < last.totalCount ? last.page + 1 : undefined),
    enabled: !!warehouseId,
  })
  const rows = (products.data?.pages ?? []).flatMap((p) => p.items)
  const chips = (categories.data ?? []).filter((c) => c.isActive && c.productCount > 0)

  const add = async (row: StockRow) => {
    setAdding(row.productId)
    setError(null)
    try {
      onPick(await api.getJson<ProductDetail>(`/api/v1/products/${row.productId}`))
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setAdding(null)
    }
  }

  return (
    <section aria-label="Products by picture" className="space-y-3">
      {chips.length > 0 && (
        <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Categories">
          <Chip active={!categoryId} onClick={() => setCategoryId('')}>
            All
          </Chip>
          {chips.map((c) => (
            <Chip key={c.id} active={categoryId === c.id} onClick={() => setCategoryId(c.id)}>
              {c.name} <span className="opacity-70">{c.productCount}</span>
            </Chip>
          ))}
        </div>
      )}
      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="rounded-lg border bg-muted/30 p-3">
        {products.isPending ? (
          <p className="text-sm text-muted-foreground">Loading products…</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{q ? 'No active product matches.' : 'No active products here yet.'}</p>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-3">
            {rows.map((row) => (
              <Tile key={row.productId} row={row} picked={picked.has(row.productId)} busy={adding === row.productId} onAdd={() => void add(row)} />
            ))}
          </div>
        )}
        {products.hasNextPage && (
          <div className="mt-3 flex justify-center">
            <Button type="button" variant="outline" size="sm" onClick={() => void products.fetchNextPage()} disabled={products.isFetchingNextPage}>
              {products.isFetchingNextPage ? 'Loading…' : 'Show more matches'}
            </Button>
          </div>
        )}
      </div>
    </section>
  )
}

function Tile({ row, picked, busy, onAdd }: { row: StockRow; picked: boolean; busy: boolean; onAdd: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const image = useProductThumbnail(row.productId, row.imageId, useInView(ref))
  // A product kept in batches may need one line per batch; any other product needs one line.
  const again = picked && row.trackingMode === 'batch'
  return (
    <div
      ref={ref}
      role="group"
      aria-label={`${row.name}, ${formatQty(row.onHand, row.unitDecimals)} ${row.unitCode} in stock`}
      className={cn('flex flex-col overflow-hidden rounded-xl border bg-card shadow-xs', picked && 'border-primary ring-1 ring-primary')}
    >
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-white">
        {image ? <img src={image} alt="" className="absolute inset-0 size-full object-contain p-2" /> : <ProductInitials name={row.name} className="text-3xl" />}
      </div>
      <div className="flex flex-1 flex-col gap-0.5 p-3">
        <span className="line-clamp-2 text-sm leading-snug font-medium">{row.name}</span>
        {(row.brand || row.model) && <span className="truncate text-xs text-muted-foreground">{[row.brand, row.model].filter(Boolean).join(' · ')}</span>}
        <span className="font-mono text-xs text-muted-foreground">{row.sku}</span>
        <span className={cn('mt-auto text-xs', row.onHand <= 0 ? 'text-danger' : 'text-muted-foreground')}>
          {formatQty(row.onHand, row.unitDecimals)} {row.unitCode} in stock
        </span>
      </div>
      <div className="px-3 pb-3">
        {picked && !again ? (
          <span className="flex h-9 items-center justify-center gap-1.5 rounded-md bg-primary/10 text-sm font-medium text-primary">
            <Check className="size-4" aria-hidden /> On the list
          </span>
        ) : (
          <Button type="button" className="h-9 w-full" onClick={onAdd} disabled={busy} aria-label={`Add ${row.name} to the list`}>
            <Plus aria-hidden /> {busy ? 'Adding…' : again ? 'Add another batch' : 'Add'}
          </Button>
        )}
      </div>
    </div>
  )
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'h-9 shrink-0 rounded-full border px-4 text-sm font-medium whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
        active ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-muted',
      )}
    >
      {children}
    </button>
  )
}
