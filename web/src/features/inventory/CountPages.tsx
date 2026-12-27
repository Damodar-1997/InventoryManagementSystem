import { type AdjustmentLineView, type AdjustmentView, type CountEntry, type CountLinesPage, type CountPosted, type CountProgress, toQuery } from '@ims/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import { EmptyState, PageHeader, Pagination, QueryState } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { buttonVariants } from '@/components/ui/button-variants'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { Field, Input, Select, Textarea } from '@/components/ui/form'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { useCan } from '@/lib/access'
import { api, errorMessage } from '@/lib/api'
import { categoryTree, fieldErrors, parseAmount, useCategories } from '../products/queries'
import { ProductPicker } from './NewAdjustmentPage'
import { formatDate, formatQty, formatSigned, inventoryKeys, useWarehouses, warehouseLabel } from './queries'
import { useFilters, useSearchBox } from './hooks'
import { InventoryNav } from './StockPage'

/** Start a count: the sheet lists every active product of the warehouse (or one category) with its book quantity now. */
export function StartCountPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const warehouses = useWarehouses()
  const categories = useCategories()
  const [requestId] = useState(() => crypto.randomUUID())
  const start = useMutation({
    mutationFn: (body: object) => api.send<AdjustmentView>('POST', '/api/v1/inventory/counts', body),
    onSuccess: (count) => {
      void queryClient.invalidateQueries({ queryKey: inventoryKeys.all })
      navigate(`/inventory/counts/${count.id}`, { replace: true })
    },
  })
  const errors = fieldErrors(start.error)
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    start.mutate({
      warehouseId: String(form.get('warehouseId') ?? ''),
      categoryId: String(form.get('categoryId') ?? '') || null,
      reason: String(form.get('reason') ?? '').trim() || null,
      requestId,
    })
  }
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader title="Start a stock count" description="Stock keeps moving while you count. Posting compares what you counted with the book quantity at the start, and lists products sold or received in between." />
      <InventoryNav />
      <Card>
        <CardContent className="pt-6">
          <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
            <Field label="Warehouse" error={errors.warehouseId}>
              {(props) => (
                <Select {...props} name="warehouseId">
                  {(warehouses.data ?? []).map((w) => (
                    <option key={w.id} value={w.id}>
                      {warehouseLabel(w, warehouses.data ?? [])}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Category" error={errors.categoryId} hint="Count one category at a time in a large store.">
              {(props) => (
                <Select {...props} name="categoryId">
                  <option value="">All products</option>
                  {categoryTree(categories.data ?? []).map(({ category, depth }) => (
                    <option key={category.id} value={category.id}>
                      {depth === 1 ? `\u00a0\u00a0\u00a0${category.name}` : category.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Note (optional)" error={errors.reason} className="sm:col-span-2">
              {(props) => <Textarea {...props} name="reason" rows={2} maxLength={300} placeholder="e.g. Year-end count" />}
            </Field>
            {start.error && Object.keys(errors).length === 0 && (
              <Alert variant="error" className="sm:col-span-2">
                {errorMessage(start.error)}
              </Alert>
            )}
            <div className="flex justify-end gap-2 sm:col-span-2">
              <Link to="/inventory/counts" className={buttonVariants({ variant: 'outline' })}>
                Back
              </Link>
              <Button type="submit" disabled={start.isPending || !warehouses.data?.length}>
                {start.isPending ? 'Preparing the sheet…' : 'Start count'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}

/** The count sheet: type what is on the shelf; each line saves as you leave it, so several people can count at once. */
export function CountSheetPage() {
  const { countId = '' } = useParams()
  const count = useQuery({
    queryKey: inventoryKeys.adjustment(countId),
    queryFn: () => api.getJson<AdjustmentView>(`/api/v1/inventory/adjustments/${countId}`),
  })
  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <QueryState query={count}>{(data) => (data.status === 'draft' ? <Sheet count={data} /> : <Navigate to={`/inventory/adjustments/${data.id}`} replace />)}</QueryState>
    </div>
  )
}

function Sheet({ count }: { count: AdjustmentView }) {
  const { can } = useCan()
  const queryClient = useQueryClient()
  const { params, update, page, pageSize, setPageSize } = useFilters(50)
  const { search, setSearch, q } = useSearchBox()
  const filter = params.get('filter') ?? ''
  const canCount = can({ permission: 'inventory.count' })
  const query = { q: q || undefined, filter: filter || undefined, page, pageSize }
  const lines = useQuery({
    queryKey: inventoryKeys.countLines(count.id, query),
    queryFn: () => api.getJson<CountLinesPage>(`/api/v1/inventory/counts/${count.id}/lines${toQuery(query)}`),
    placeholderData: (previous) => previous,
  })
  // The newer of the last saved progress and the last loaded page (others may be counting too).
  const [saved, setSaved] = useState<{ progress: CountProgress; at: number } | null>(null)
  const setProgress = (progress: CountProgress) => setSaved({ progress, at: Date.now() })
  const progress = saved && saved.at > lines.dataUpdatedAt ? saved.progress : (lines.data?.progress ?? saved?.progress ?? null)
  const [posting, setPosting] = useState(false)
  const [discarding, setDiscarding] = useState(false)
  const [posted, setPosted] = useState<CountPosted | null>(null)
  const [pickNote, setPickNote] = useState<string | null>(null)

  const save = useMutation({
    mutationFn: (entries: CountEntry[]) => api.send<CountProgress>('PUT', `/api/v1/inventory/counts/${count.id}/lines`, { entries }),
    onSuccess: (next) => setProgress(next),
  })
  const addProduct = useMutation({
    mutationFn: (entries: CountEntry[]) => api.send<CountProgress>('PUT', `/api/v1/inventory/counts/${count.id}/lines`, { entries }),
    onSuccess: (next) => {
      setProgress(next)
      void queryClient.invalidateQueries({ queryKey: ['inventory', 'count', count.id] })
    },
  })

  if (posted) return <PostedSummary result={posted} />

  return (
    <>
      <PageHeader
        title={`Stock count ${count.adjustmentNo}`}
        description={`${count.warehouseName}${count.categoryName ? ` · ${count.categoryName}` : ''} · started ${formatDate(count.adjustmentDate)}`}
        actions={
          <>
            <Link to="/inventory/counts" className={buttonVariants({ variant: 'outline' })}>
              <ArrowLeft aria-hidden /> All counts
            </Link>
            {canCount && (
              <>
                <Button variant="outline" onClick={() => setDiscarding(true)}>
                  Discard
                </Button>
                <Button onClick={() => setPosting(true)} disabled={!progress?.counted}>
                  Post count
                </Button>
              </>
            )}
          </>
        }
      />
      <InventoryNav />
      {progress && (
        <p className="text-sm" aria-live="polite">
          Counted <strong>{progress.counted}</strong> of {progress.lines} lines · <strong>{progress.withVariance}</strong> differ from the book quantity
          {save.isPending && ' · saving…'}
        </p>
      )}
      {save.error && <Alert variant="error">{errorMessage(save.error)}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Input aria-label="Search the sheet" placeholder="Search by name, SKU, brand, model, category… or scan a barcode" className="min-w-60 flex-1" value={search} onChange={(event) => setSearch(event.target.value)} />
        <Select aria-label="Show" className="w-48" value={filter} onChange={(event) => update({ filter: event.target.value })}>
          <option value="">All lines</option>
          <option value="uncounted">Not counted yet</option>
          <option value="counted">Counted</option>
          <option value="variance">With a difference</option>
        </Select>
      </div>
      {canCount && (
        <details className="rounded-md border p-3">
          <summary className="cursor-pointer text-sm font-medium">Found a product that is not on the sheet?</summary>
          <div className="mt-3 space-y-2">
            <ProductPicker
              label="Add a product to the sheet"
              onPick={(product) => {
                setPickNote(null)
                if (product.trackingMode === 'batch' && can({ feature: 'BATCH_TRACKING' })) {
                  setPickNote(`Batches of ${product.name} that have stock are already on the sheet. Record a new batch with Stock in.`)
                  return
                }
                addProduct.mutate([{ productId: product.id, batchId: null, countedQty: null }])
              }}
            />
            {addProduct.error && <Alert variant="error">{errorMessage(addProduct.error)}</Alert>}
            {pickNote && <Alert>{pickNote}</Alert>}
          </div>
        </details>
      )}
      <QueryState query={lines}>
        {(data) =>
          data.lines.items.length === 0 ? (
            <EmptyState>No lines match.</EmptyState>
          ) : (
            <>
              <Table aria-busy={lines.isFetching}>
                <THead>
                  <tr>
                    <TH>Product</TH>
                    <TH>Batch</TH>
                    <TH className="text-right">Book qty</TH>
                    <TH className="w-40">Counted</TH>
                    <TH className="text-right">Difference</TH>
                  </tr>
                </THead>
                <TBody>
                  {data.lines.items.map((line) => (
                    <CountRow key={line.id} line={line} readOnly={!canCount} onSave={(countedQty) => save.mutate([{ productId: line.productId, batchId: line.batchId, countedQty }])} />
                  ))}
                </TBody>
              </Table>
              <Pagination page={data.lines.page} pageSize={data.lines.pageSize} totalCount={data.lines.totalCount} onPageChange={(next) => update({ page: String(next) })} onPageSizeChange={setPageSize} />
            </>
          )
        }
      </QueryState>
      {posting && progress && <PostDialog count={count} progress={progress} onClose={() => setPosting(false)} onPosted={setPosted} />}
      {discarding && <DiscardDialog count={count} onClose={() => setDiscarding(false)} />}
    </>
  )
}

function CountRow({ line, readOnly, onSave }: { line: AdjustmentLineView; readOnly: boolean; onSave: (counted: number | null) => void }) {
  const [value, setValue] = useState(line.countedQty === null ? '' : String(line.countedQty))
  const [saved, setSaved] = useState(line.countedQty)
  const parsed = parseAmount(value)
  const invalid = Number.isNaN(parsed) || (parsed !== null && parsed < 0)
  const variance = parsed === null || invalid ? null : parsed - (line.systemQty ?? 0)
  const commit = () => {
    if (invalid || parsed === saved) return
    setSaved(parsed)
    onSave(parsed)
  }
  return (
    <TR>
      <TD>
        <div className="font-medium">{line.productName}</div>
        <div className="font-mono text-xs text-muted-foreground">{line.sku}</div>
      </TD>
      <TD className="text-xs">
        {line.batchNo ?? '—'}
        {line.expiryDate && <div className="text-muted-foreground">exp {formatDate(line.expiryDate)}</div>}
      </TD>
      <TD className="text-right tabular-nums">{formatQty(line.systemQty, line.unitDecimals, line.baseUnitCode)}</TD>
      <TD>
        <Input
          aria-label={`Counted ${line.productName}${line.batchNo ? ` batch ${line.batchNo}` : ''}`}
          inputMode="decimal"
          value={value}
          readOnly={readOnly}
          aria-invalid={invalid}
          onChange={(event) => setValue(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              commit()
            }
          }}
        />
      </TD>
      <TD className={variance ? (variance < 0 ? 'text-right text-danger tabular-nums' : 'text-right text-success tabular-nums') : 'text-right tabular-nums'}>
        {variance === null ? '—' : formatSigned(variance, line.unitDecimals)}
      </TD>
    </TR>
  )
}

function PostDialog({ count, progress, onClose, onPosted }: { count: AdjustmentView; progress: CountProgress; onClose: () => void; onPosted: (result: CountPosted) => void }) {
  const queryClient = useQueryClient()
  const post = useMutation({
    mutationFn: () => api.send<CountPosted>('POST', `/api/v1/inventory/counts/${count.id}/post`),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: inventoryKeys.all })
      onPosted(result)
    },
  })
  const uncounted = progress.lines - progress.counted
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Post count ${count.adjustmentNo}?`}
      description={`${progress.withVariance} counted lines differ from the book quantity; stock is moved by the difference.${uncounted > 0 ? ` ${uncounted} lines not counted are left as they are.` : ''}`}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Keep counting
          </Button>
          <Button onClick={() => post.mutate()} disabled={post.isPending}>
            {post.isPending ? 'Posting…' : 'Post count'}
          </Button>
        </>
      }
    >
      {post.error && <Alert variant="error">{errorMessage(post.error)}</Alert>}
    </Dialog>
  )
}

function DiscardDialog({ count, onClose }: { count: AdjustmentView; onClose: () => void }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const discard = useMutation({
    mutationFn: (reason: string) => api.send<AdjustmentView>('POST', `/api/v1/inventory/counts/${count.id}/discard`, { reason }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: inventoryKeys.all })
      navigate('/inventory/counts', { replace: true })
    },
  })
  const errors = fieldErrors(discard.error)
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Discard count ${count.adjustmentNo}?`}
      description="No stock moves. The count stays on record as cancelled."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Keep it
          </Button>
          <Button type="submit" form="discard-count" variant="danger" disabled={discard.isPending}>
            Discard count
          </Button>
        </>
      }
    >
      <form
        id="discard-count"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          discard.mutate(String(new FormData(event.currentTarget).get('reason') ?? '').trim())
        }}
      >
        <Field label="Reason" error={errors.reason}>
          {(props) => <Textarea {...props} name="reason" rows={2} maxLength={300} autoFocus />}
        </Field>
        {discard.error && !errors.reason && <Alert variant="error">{errorMessage(discard.error)}</Alert>}
      </form>
    </Dialog>
  )
}

function PostedSummary({ result }: { result: CountPosted }) {
  return (
    <>
      <PageHeader title={`Count ${result.adjustment.adjustmentNo} posted`} />
      <InventoryNav />
      <Alert variant="success">Stock now matches what was counted.</Alert>
      {result.movedDuringCount.length > 0 && (
        <Card>
          <CardContent className="space-y-2 pt-6">
            <p className="text-sm">These products moved while the count was open. Check that the shelf was counted before or after those movements:</p>
            <ul className="list-disc pl-5 text-sm">
              {result.movedDuringCount.map((m) => (
                <li key={m.productId}>
                  <Link to={`/inventory/products/${m.productId}`} className="text-primary hover:underline">
                    {m.productName}
                  </Link>{' '}
                  ({formatSigned(m.quantity)})
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
      <Link to={`/inventory/adjustments/${result.adjustment.id}`} className={buttonVariants()}>
        View the posted count
      </Link>
    </>
  )
}
