import { type PagedResult, type StockRow, type StockSummary, toQuery } from '@ims/shared'
import { useQuery } from '@tanstack/react-query'
import { Plus, Search } from 'lucide-react'

import { Link, NavLink } from 'react-router'
import { ListExportButtons } from '@/components/ExportButtons'
import { EmptyState, PageHeader, Pagination, QueryState } from '@/components/common'
import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button-variants'
import { Card, CardContent } from '@/components/ui/card'
import { Input, Select } from '@/components/ui/form'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { useCan } from '@/lib/access'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { categoryTree, formatMoney, useCategories } from '../products/queries'
import { useFilters, useSearchBox } from './hooks'
import { formatQty, inventoryKeys, levelLabels, levelVariant, useWarehouses, warehouseLabel } from './queries'

/** Tabs across the Inventory area. Each tab shows only when the business has its feature and the user its permission. */
export function InventoryNav() {
  const { can } = useCan()
  const links = [
    { to: '/inventory', label: 'Stock', end: true, show: true },
    { to: '/inventory/adjustments', label: 'Adjustments', end: false, show: true },
    { to: '/inventory/counts', label: 'Stock counts', end: false, show: true },
    { to: '/inventory/movements', label: 'Ledger', end: false, show: can({ permission: 'inventory.ledger.view' }) },
    { to: '/inventory/expiry', label: 'Expiry', end: false, show: can({ feature: 'EXPIRY', permission: 'inventory.expiry.view' }) },
  ]
  return (
    <nav aria-label="Inventory area" className="flex gap-1 overflow-x-auto border-b">
      {links
        .filter((link) => link.show)
        .map((link) => (
          <NavLink
            key={link.to}
            to={link.to}
            end={link.end}
            className={({ isActive }) =>
              cn(
                '-mb-px border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap',
                isActive ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
              )
            }
          >
            {link.label}
          </NavLink>
        ))}
    </nav>
  )
}

export function WarehouseFilter({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const warehouses = useWarehouses()
  const all = warehouses.data ?? []
  if (all.length < 2) return null
  return (
    <Select aria-label="Warehouse" className="w-52" value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">All warehouses</option>
      {all.map((w) => (
        <option key={w.id} value={w.id}>
          {warehouseLabel(w, all)}
        </option>
      ))}
    </Select>
  )
}

export function StockPage() {
  const { can } = useCan()
  const { params, update, page, pageSize, setPageSize } = useFilters()
  const { search, setSearch, q } = useSearchBox()
  const level = params.get('level') ?? ''
  const warehouseId = params.get('warehouse') ?? ''
  const categoryId = params.get('category') ?? ''
  const sort = params.get('sort') ?? 'name'
  const categories = useCategories()

  const query = { q: q || undefined, level: level || undefined, warehouseId: warehouseId || undefined, categoryId: categoryId || undefined, sort, page, pageSize }
  const stock = useQuery({
    queryKey: inventoryKeys.stock(query),
    queryFn: () => api.getJson<PagedResult<StockRow>>(`/api/v1/inventory/stock${toQuery(query)}`),
    placeholderData: (previous) => previous,
  })
  const summary = useQuery({
    queryKey: inventoryKeys.summary(warehouseId),
    queryFn: () => api.getJson<StockSummary>(`/api/v1/inventory/stock/summary${toQuery({ warehouseId: warehouseId || undefined })}`),
  })
  const canAdjust = ['inventory.opening_stock', 'inventory.stock_in', 'inventory.stock_out', 'inventory.adjust'].some((permission) => can({ permission }))
  const showValue = stock.data?.items.some((row) => row.stockValue !== null) ?? false

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader
        title="Inventory"
        description="Stock on hand in every warehouse, with low and out-of-stock products picked out."
        actions={
          <>
            {can({ permission: 'inventory.export' }) && <ListExportButtons path="/api/v1/inventory/stock/export" query={query} name="stock" />}
            {canAdjust && (
              <Link to="/inventory/adjustments/new" className={buttonVariants()}>
                <Plus aria-hidden /> Record stock
              </Link>
            )}
          </>
        }
      />
      <InventoryNav />
      {summary.data && (
        <div className="grid gap-3 sm:grid-cols-4">
          <SummaryTile label="Active products" value={summary.data.productCount} onClick={() => update({ level: '' })} active={level === ''} />
          <SummaryTile label="Low stock" value={summary.data.lowCount} tone="warning" onClick={() => update({ level: 'low' })} active={level === 'low'} />
          <SummaryTile label="Out of stock" value={summary.data.outCount} tone="danger" onClick={() => update({ level: 'out' })} active={level === 'out'} />
          {summary.data.stockValue !== null && <SummaryTile label="Stock value (at average cost)" value={formatMoney(summary.data.stockValue)} />}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-60 flex-1">
          <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" aria-hidden />
          <Input aria-label="Search stock" placeholder="Search by name, SKU, brand, model, category… or scan a barcode" className="pl-9" value={search} onChange={(event) => setSearch(event.target.value)} />
        </div>
        <WarehouseFilter value={warehouseId} onChange={(value) => update({ warehouse: value })} />
        <Select aria-label="Category" className="w-48" value={categoryId} onChange={(event) => update({ category: event.target.value })}>
          <option value="">All categories</option>
          {categoryTree(categories.data ?? []).map(({ category, depth }) => (
            <option key={category.id} value={category.id}>
              {depth === 1 ? `\u00a0\u00a0\u00a0${category.name}` : category.name}
            </option>
          ))}
        </Select>
        <Select aria-label="Stock level" className="w-44" value={level} onChange={(event) => update({ level: event.target.value })}>
          <option value="">All levels</option>
          <option value="attention">Low or out of stock</option>
          <option value="low">Low stock</option>
          <option value="out">Out of stock</option>
          <option value="ok">In stock</option>
        </Select>
        <Select aria-label="Sort by" className="w-44" value={sort} onChange={(event) => update({ sort: event.target.value })}>
          <option value="name">Name A–Z</option>
          <option value="sku">SKU</option>
          <option value="stock">Stock, lowest first</option>
          <option value="-stock">Stock, highest first</option>
          {showValue && <option value="-value">Value, highest first</option>}
        </Select>
      </div>
      <QueryState query={stock}>
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState>{q || level || categoryId ? 'No products match.' : 'No products yet. Add products first, then enter their opening stock.'}</EmptyState>
          ) : (
            <>
              <Table aria-busy={stock.isFetching}>
                <THead>
                  <tr>
                    <TH>Product</TH>
                    <TH>Category</TH>
                    <TH className="text-right">On hand</TH>
                    <TH className="text-right">Minimum</TH>
                    <TH>Level</TH>
                    {showValue && <TH className="text-right">Avg cost</TH>}
                    {showValue && <TH className="text-right">Value</TH>}
                  </tr>
                </THead>
                <TBody>
                  {data.items.map((row) => (
                    <TR key={row.productId}>
                      <TD>
                        <Link to={`/inventory/products/${row.productId}${warehouseId ? `?warehouse=${warehouseId}` : ''}`} className="font-medium text-primary hover:underline">
                          {row.name}
                        </Link>
                        <div className="font-mono text-xs text-muted-foreground">{row.sku}</div>
                      </TD>
                      <TD>{row.categoryName ?? '—'}</TD>
                      <TD className="text-right whitespace-nowrap tabular-nums">{formatQty(row.onHand, row.unitDecimals, row.unitCode)}</TD>
                      <TD className="text-right whitespace-nowrap tabular-nums">{formatQty(row.minStockLevel, row.unitDecimals)}</TD>
                      <TD>
                        <Badge variant={levelVariant[row.level]}>{levelLabels[row.level]}</Badge>
                      </TD>
                      {showValue && <TD className="text-right tabular-nums">{formatMoney(row.averageCost)}</TD>}
                      {showValue && <TD className="text-right tabular-nums">{formatMoney(row.stockValue)}</TD>}
                    </TR>
                  ))}
                </TBody>
              </Table>
              <Pagination page={data.page} pageSize={data.pageSize} totalCount={data.totalCount} onPageChange={(next) => update({ page: String(next) })} onPageSizeChange={setPageSize} />
            </>
          )
        }
      </QueryState>
    </div>
  )
}

function SummaryTile({ label, value, tone, onClick, active }: { label: string; value: number | string; tone?: 'warning' | 'danger'; onClick?: () => void; active?: boolean }) {
  const content = (
    <CardContent className="p-4">
      <div className="text-sm text-muted-foreground">{label}</div>
      <div className={cn('text-2xl font-semibold tabular-nums', tone === 'warning' && 'text-warning', tone === 'danger' && 'text-danger')}>{value}</div>
    </CardContent>
  )
  return (
    <Card className={cn(active && 'ring-2 ring-primary')}>
      {onClick ? (
        <button type="button" className="w-full text-left" onClick={onClick} aria-pressed={active}>
          {content}
        </button>
      ) : (
        content
      )}
    </Card>
  )
}
