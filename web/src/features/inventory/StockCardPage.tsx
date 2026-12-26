import { type MovementView, type PagedResult, type ProductStockView, type StockCardView, toQuery } from '@ims/shared'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Plus } from 'lucide-react'
import { Link, useParams } from 'react-router'
import { EmptyState, PageHeader, Pagination, QueryState } from '@/components/common'
import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button-variants'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, Input, Select } from '@/components/ui/form'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { useCan } from '@/lib/access'
import { api } from '@/lib/api'
import { formatMoney } from '../products/queries'
import { formatDate, formatDateTime, formatQty, formatSigned, inventoryKeys, levelLabels, levelVariant, movementTypeLabels } from './queries'
import { useFilters } from './hooks'
import { InventoryNav, WarehouseFilter } from './StockPage'

/** One product: stock per warehouse and batch, and its stock card (opening, in, out, closing and each movement). */
export function StockCardPage() {
  const { productId = '' } = useParams()
  const { can } = useCan()
  const { params, update, page, pageSize, setPageSize } = useFilters(50)
  const warehouseId = params.get('warehouse') ?? ''
  const from = params.get('from') ?? ''
  const to = params.get('to') ?? ''
  const canSeeLedger = can({ permission: 'inventory.ledger.view' })

  const stock = useQuery({
    queryKey: inventoryKeys.product(productId, warehouseId),
    queryFn: () => api.getJson<ProductStockView>(`/api/v1/inventory/products/${productId}/stock${toQuery({ warehouseId: warehouseId || undefined })}`),
  })
  const cardQuery = { warehouseId: warehouseId || undefined, from: from || undefined, to: to || undefined, page, pageSize }
  const card = useQuery({
    queryKey: inventoryKeys.card(productId, cardQuery),
    queryFn: () => api.getJson<StockCardView>(`/api/v1/inventory/products/${productId}/card${toQuery(cardQuery)}`),
    enabled: canSeeLedger,
    placeholderData: (previous) => previous,
  })

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <QueryState query={stock}>
        {(product) => (
          <>
            <PageHeader
              title={product.name}
              description={
                <span className="font-mono text-xs">
                  {product.sku} · counted in {product.unitCode}
                </span>
              }
              actions={
                <>
                  <Link to="/inventory" className={buttonVariants({ variant: 'outline' })}>
                    <ArrowLeft aria-hidden /> All stock
                  </Link>
                  {can({ permission: 'products.view' }) && (
                    <Link to={`/products/${product.productId}`} className={buttonVariants({ variant: 'outline' })}>
                      Product details
                    </Link>
                  )}
                  {can({ permission: 'inventory.stock_in' }) && (
                    <Link to={`/inventory/adjustments/new?type=stock_in&product=${product.productId}`} className={buttonVariants()}>
                      <Plus aria-hidden /> Record stock
                    </Link>
                  )}
                </>
              }
            />
            <InventoryNav />
            <div className="flex flex-wrap items-center gap-3">
              <WarehouseFilter value={warehouseId} onChange={(value) => update({ warehouse: value })} />
              <span className="text-2xl font-semibold tabular-nums">{formatQty(product.onHand, product.unitDecimals, product.unitCode)}</span>
              <Badge variant={levelVariant[product.level]}>{levelLabels[product.level]}</Badge>
              {product.minStockLevel !== null && <span className="text-sm text-muted-foreground">Minimum {formatQty(product.minStockLevel, product.unitDecimals, product.unitCode)}</span>}
              {product.stockValue !== null && <span className="text-sm text-muted-foreground">Value {formatMoney(product.stockValue)}</span>}
            </div>
            <Positions product={product} />
          </>
        )}
      </QueryState>

      {canSeeLedger && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-end justify-between gap-3">
            <CardTitle>Stock card</CardTitle>
            <div className="flex flex-wrap gap-2">
              <Field label="From" className="w-40">
                {(props) => <Input {...props} type="date" value={from} onChange={(event) => update({ from: event.target.value })} />}
              </Field>
              <Field label="To" className="w-40">
                {(props) => <Input {...props} type="date" value={to} onChange={(event) => update({ to: event.target.value })} />}
              </Field>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <QueryState query={card}>
              {(data) => (
                <>
                  <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                    <Total label="Opening" value={data.opening} decimals={data.product.unitDecimals} />
                    <Total label="In" value={data.quantityIn} decimals={data.product.unitDecimals} />
                    <Total label="Out" value={data.quantityOut} decimals={data.product.unitDecimals} />
                    <Total label="Closing" value={data.closing} decimals={data.product.unitDecimals} />
                  </dl>
                  <MovementsTable movements={data.movements} decimals={data.product.unitDecimals} running onPageChange={(next) => update({ page: String(next) })} onPageSizeChange={setPageSize} />
                </>
              )}
            </QueryState>
          </CardContent>
        </Card>
      )}
    </div>
  )
}

function Total({ label, value, decimals }: { label: string; value: number; decimals: number }) {
  return (
    <div className="rounded-md border p-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums">{formatQty(value, decimals)}</dd>
    </div>
  )
}

function Positions({ product }: { product: ProductStockView }) {
  if (product.positions.length === 0) return <EmptyState>No stock recorded yet.</EmptyState>
  const batched = product.positions.some((p) => p.batchNo)
  const cost = product.positions.some((p) => p.averageCost !== null)
  return (
    <Table>
      <THead>
        <tr>
          <TH>Warehouse</TH>
          {batched && <TH>Batch</TH>}
          {batched && <TH>Expiry</TH>}
          <TH className="text-right">On hand</TH>
          <TH className="text-right">Reserved</TH>
          <TH className="text-right">Available</TH>
          {cost && <TH className="text-right">Avg cost</TH>}
          {cost && <TH className="text-right">Value</TH>}
        </tr>
      </THead>
      <TBody>
        {product.positions.map((p) => (
          <TR key={`${p.warehouseId}-${p.batchId ?? ''}`}>
            <TD>{p.warehouseName}</TD>
            {batched && <TD className="font-mono text-xs">{p.batchNo ?? '—'}</TD>}
            {batched && <TD>{formatDate(p.expiryDate)}</TD>}
            <TD className="text-right tabular-nums">{formatQty(p.onHand, product.unitDecimals)}</TD>
            <TD className="text-right tabular-nums">{formatQty(p.reserved, product.unitDecimals)}</TD>
            <TD className="text-right tabular-nums">{formatQty(p.available, product.unitDecimals)}</TD>
            {cost && <TD className="text-right tabular-nums">{formatMoney(p.averageCost)}</TD>}
            {cost && <TD className="text-right tabular-nums">{formatMoney(p.stockValue)}</TD>}
          </TR>
        ))}
      </TBody>
    </Table>
  )
}

/** Ledger rows, newest first. With `running`, the balance column is the running balance of the selection. */
export function MovementsTable({
  movements,
  decimals = 3,
  running = false,
  showProduct = false,
  onPageChange,
  onPageSizeChange,
}: {
  movements: PagedResult<MovementView>
  decimals?: number
  running?: boolean
  showProduct?: boolean
  onPageChange: (page: number) => void
  onPageSizeChange?: (pageSize: number) => void
}) {
  if (movements.items.length === 0) return <EmptyState>No movements in this period.</EmptyState>
  const cost = movements.items.some((m) => m.unitCost !== null)
  return (
    <>
      <Table>
        <THead>
          <tr>
            <TH>When</TH>
            {showProduct && <TH>Product</TH>}
            <TH>Type</TH>
            <TH>Reference</TH>
            <TH className="text-right">Quantity</TH>
            {cost && <TH className="text-right">Cost</TH>}
            <TH className="text-right">Balance</TH>
          </tr>
        </THead>
        <TBody>
          {movements.items.map((m) => (
            <TR key={m.id}>
              <TD className="text-xs whitespace-nowrap">
                {formatDateTime(m.occurredAt)}
                <div className="text-muted-foreground">{m.createdByName}</div>
              </TD>
              {showProduct && (
                <TD>
                  <Link to={`/inventory/products/${m.productId}`} className="text-primary hover:underline">
                    {m.productName}
                  </Link>
                  <div className="font-mono text-xs text-muted-foreground">{m.sku}</div>
                </TD>
              )}
              <TD>
                {movementTypeLabels[m.type] ?? m.type}
                {m.isReversal && (
                  <Badge className="ml-2" variant="neutral">
                    Reversal
                  </Badge>
                )}
                <div className="text-xs text-muted-foreground">
                  {m.warehouseName}
                  {m.batchNo && ` · batch ${m.batchNo}`}
                </div>
              </TD>
              <TD>
                {m.referenceType === 'stock_adjustment' ? (
                  <Link to={`/inventory/adjustments/${m.referenceId}`} className="font-mono text-xs text-primary hover:underline">
                    {m.referenceNo}
                  </Link>
                ) : (
                  <span className="font-mono text-xs">{m.referenceNo}</span>
                )}
                {m.reason && <div className="max-w-60 truncate text-xs text-muted-foreground">{m.reason}</div>}
              </TD>
              <TD className={m.quantity < 0 ? 'text-right text-danger tabular-nums' : 'text-right text-success tabular-nums'}>
                {formatSigned(m.quantity, decimals)}
                {m.enteredUnitCode && m.enteredQuantity !== null && <div className="text-xs text-muted-foreground">{formatQty(m.enteredQuantity, 3, m.enteredUnitCode)}</div>}
              </TD>
              {cost && <TD className="text-right tabular-nums">{formatMoney(m.unitCost)}</TD>}
              <TD className="text-right font-medium tabular-nums">{formatQty(running ? m.runningBalance : m.balanceAfter, decimals)}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
      <Pagination page={movements.page} pageSize={movements.pageSize} totalCount={movements.totalCount} onPageChange={onPageChange} onPageSizeChange={onPageSizeChange} />
    </>
  )
}

/** The whole ledger, newest first, filtered by type and dates. */
export function MovementsPage() {
  const { params, update, page, pageSize, setPageSize } = useFilters(50)
  const warehouseId = params.get('warehouse') ?? ''
  const type = params.get('type') ?? ''
  const from = params.get('from') ?? ''
  const to = params.get('to') ?? ''
  const query = { warehouseId: warehouseId || undefined, type: type || undefined, from: from || undefined, to: to || undefined, page, pageSize }
  const movements = useQuery({
    queryKey: ['inventory', 'movements', query],
    queryFn: () => api.getJson<PagedResult<MovementView>>(`/api/v1/inventory/movements${toQuery(query)}`),
    placeholderData: (previous) => previous,
  })
  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader title="Inventory" description="Every stock movement, newest first. Movements are never edited or deleted; a cancellation adds a reversal." />
      <InventoryNav />
      <div className="flex flex-wrap items-end gap-2">
        <WarehouseFilter value={warehouseId} onChange={(value) => update({ warehouse: value })} />
        <Select aria-label="Movement type" className="w-48" value={type} onChange={(event) => update({ type: event.target.value })}>
          <option value="">All movements</option>
          {Object.entries(movementTypeLabels).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
        <Input aria-label="From" type="date" className="w-40" value={from} onChange={(event) => update({ from: event.target.value })} />
        <Input aria-label="To" type="date" className="w-40" value={to} onChange={(event) => update({ to: event.target.value })} />
      </div>
      <QueryState query={movements}>{(data) => <MovementsTable movements={data} showProduct onPageChange={(next) => update({ page: String(next) })} onPageSizeChange={setPageSize} />}</QueryState>
    </div>
  )
}
