import { type AdjustmentListItem, type AdjustmentType, type PagedResult, toQuery } from '@ims/shared'
import { useQuery } from '@tanstack/react-query'
import { ClipboardList, Plus, Search } from 'lucide-react'
import { Link } from 'react-router'
import { EmptyState, PageHeader, Pagination, QueryState } from '@/components/common'
import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button-variants'
import { Input, Select } from '@/components/ui/form'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { useCan } from '@/lib/access'
import { api } from '@/lib/api'
import { adjustmentPermission, adjustmentTypeLabels, formatDate, inventoryKeys, statusLabels, statusVariant } from './queries'
import { useFilters, useSearchBox } from './hooks'
import { InventoryNav, WarehouseFilter } from './StockPage'

/** Posted stock documents (opening, in, out, damage, expiry, correction), or physical counts with `counts`. */
export function AdjustmentsPage({ counts = false }: { counts?: boolean }) {
  const { can } = useCan()
  const { params, update, page, pageSize, setPageSize } = useFilters()
  const { search, setSearch, q } = useSearchBox()
  const type = counts ? 'physical_count' : (params.get('type') ?? '')
  const status = params.get('status') ?? ''
  const warehouseId = params.get('warehouse') ?? ''
  const query = { type: type || undefined, status: status || undefined, warehouseId: warehouseId || undefined, q: q || undefined, page, pageSize }
  const list = useQuery({
    queryKey: inventoryKeys.adjustments(query),
    queryFn: () => api.getJson<PagedResult<AdjustmentListItem>>(`/api/v1/inventory/adjustments${toQuery(query)}`),
    placeholderData: (previous) => previous,
  })
  const types = (Object.keys(adjustmentTypeLabels) as AdjustmentType[]).filter((t) => t !== 'physical_count')
  const canCreate = counts ? can({ permission: 'inventory.count' }) : types.some((t) => can({ permission: adjustmentPermission[t] }))

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader
        title="Inventory"
        description={
          counts
            ? 'Count what is on the shelf; posting moves stock by the difference from the book quantity.'
            : 'Each document posts its stock movements at once. To undo one, cancel it: the movements are reversed and both stay on record.'
        }
        actions={
          canCreate &&
          (counts ? (
            <Link to="/inventory/counts/new" className={buttonVariants()}>
              <ClipboardList aria-hidden /> Start a count
            </Link>
          ) : (
            <Link to="/inventory/adjustments/new" className={buttonVariants()}>
              <Plus aria-hidden /> Record stock
            </Link>
          ))
        }
      />
      <InventoryNav />
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-60 flex-1">
          <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" aria-hidden />
          <Input aria-label="Search documents" placeholder="Search by number or reason" className="pl-9" value={search} onChange={(event) => setSearch(event.target.value)} />
        </div>
        <WarehouseFilter value={warehouseId} onChange={(value) => update({ warehouse: value })} />
        {!counts && (
          <Select aria-label="Type" className="w-44" value={type} onChange={(event) => update({ type: event.target.value })}>
            <option value="">All types</option>
            {types.map((t) => (
              <option key={t} value={t}>
                {adjustmentTypeLabels[t]}
              </option>
            ))}
          </Select>
        )}
        <Select aria-label="Status" className="w-40" value={status} onChange={(event) => update({ status: event.target.value })}>
          <option value="">All statuses</option>
          {counts && <option value="draft">Open</option>}
          <option value="posted">Posted</option>
          <option value="cancelled">Cancelled</option>
        </Select>
      </div>
      <QueryState query={list}>
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState>{counts ? 'No stock counts yet.' : 'No stock documents yet. Start with the opening stock of your products.'}</EmptyState>
          ) : (
            <>
              <Table aria-busy={list.isFetching}>
                <THead>
                  <tr>
                    <TH>Number</TH>
                    <TH>Date</TH>
                    {!counts && <TH>Type</TH>}
                    <TH>Warehouse</TH>
                    <TH>Reason</TH>
                    <TH className="text-right">Lines</TH>
                    <TH>Status</TH>
                  </tr>
                </THead>
                <TBody>
                  {data.items.map((item) => (
                    <TR key={item.id}>
                      <TD>
                        <Link
                          to={item.type === 'physical_count' && item.status === 'draft' ? `/inventory/counts/${item.id}` : `/inventory/adjustments/${item.id}`}
                          className="font-mono text-sm font-medium text-primary hover:underline"
                        >
                          {item.adjustmentNo}
                        </Link>
                        <div className="text-xs text-muted-foreground">{item.createdByName}</div>
                      </TD>
                      <TD className="whitespace-nowrap">{formatDate(item.adjustmentDate)}</TD>
                      {!counts && <TD>{adjustmentTypeLabels[item.type]}</TD>}
                      <TD>{item.warehouseName}</TD>
                      <TD className="max-w-64 truncate">{item.reason ?? '—'}</TD>
                      <TD className="text-right tabular-nums">{item.lineCount}</TD>
                      <TD>
                        <Badge variant={statusVariant[item.status]}>{statusLabels[item.status]}</Badge>
                      </TD>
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
