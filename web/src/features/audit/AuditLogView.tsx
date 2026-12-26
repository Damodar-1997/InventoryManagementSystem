import { type AuditLogItem, type PagedResult, toQuery } from '@ims/shared'
import { useQuery } from '@tanstack/react-query'
import { Fragment, useState } from 'react'
import { EmptyState, Pagination, QueryState } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/form'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/format'

/** Pretty-prints the JSON the server stored; leaves anything else as it is. */
function pretty(value: string | null): string {
  if (!value) return '—'
  try {
    return JSON.stringify(JSON.parse(value), null, 2)
  } catch {
    return value
  }
}

/** Start of a local day → ISO instant; end of day for the "to" filter so the whole day is included. */
function dayBoundary(date: string, end: boolean): string | undefined {
  if (!date) return undefined
  const value = new Date(`${date}T00:00:00`)
  if (end) value.setDate(value.getDate() + 1)
  return value.toISOString()
}

/**
 * Audit trail viewer. `endpoint` is the tenant's own log (/api/v1/audit-logs), a tenant's log seen by the platform, or
 * the platform's own log. Entries are append-only: nothing here edits them.
 */
/** Audit entries with filters. `scope` pins filters the user cannot change, e.g. one product's history. */
export function AuditLogView({ endpoint, showTenant = false, scope }: { endpoint: string; showTenant?: boolean; scope?: { entityType: string; entityId: string } }) {
  const [filters, setFilters] = useState({ from: '', to: '', action: '', entityType: '' })
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [open, setOpen] = useState<string | null>(null)

  const params = {
    from: dayBoundary(filters.from, false),
    to: dayBoundary(filters.to, true),
    action: filters.action.trim() || undefined,
    entityType: filters.entityType.trim() || undefined,
    page,
    pageSize,
  }
  const scoped = scope ? { ...params, ...scope } : params
  const logs = useQuery({
    queryKey: ['audit', endpoint, scoped],
    queryFn: () => api.getJson<PagedResult<AuditLogItem>>(`${endpoint}${toQuery(scoped)}`),
    placeholderData: (previous) => previous,
  })
  const set = (name: keyof typeof filters) => (event: { target: { value: string } }) => {
    setFilters((current) => ({ ...current, [name]: event.target.value }))
    setPage(1)
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="From">{(props) => <Input {...props} type="date" value={filters.from} onChange={set('from')} />}</Field>
        <Field label="To">{(props) => <Input {...props} type="date" value={filters.to} onChange={set('to')} />}</Field>
        <Field label="Action">{(props) => <Input {...props} placeholder="e.g. user.created" value={filters.action} onChange={set('action')} />}</Field>
        {!scope && (
          <Field label="Record type">{(props) => <Input {...props} placeholder="e.g. user" value={filters.entityType} onChange={set('entityType')} />}</Field>
        )}
      </div>
      <QueryState query={logs}>
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState>No audit entries match.</EmptyState>
          ) : (
            <>
              <Table>
                <THead>
                  <tr>
                    <TH>When</TH>
                    <TH>Who</TH>
                    <TH>Action</TH>
                    <TH>Record</TH>
                    {showTenant && <TH>Business</TH>}
                    <TH>Address</TH>
                    <TH className="sr-only">Details</TH>
                  </tr>
                </THead>
                <TBody>
                  {data.items.map((item) => (
                    <Fragment key={item.id}>
                      <TR>
                        <TD className="whitespace-nowrap">{formatDateTime(item.occurredAt)}</TD>
                        <TD>
                          {item.userName ?? 'System'}
                          {item.actingAs && <div className="text-xs text-muted-foreground">as {item.actingAs}</div>}
                        </TD>
                        <TD className="font-mono text-xs">{item.action}</TD>
                        <TD>
                          {item.entityType ?? '—'}
                          {item.entityId && <div className="font-mono text-xs text-muted-foreground">{item.entityId.slice(0, 8)}…</div>}
                        </TD>
                        {showTenant && <TD className="font-mono text-xs">{item.tenantId ? `${item.tenantId.slice(0, 8)}…` : 'Platform'}</TD>}
                        <TD>{item.ipAddress ?? '—'}</TD>
                        <TD className="text-right">
                          <Button variant="ghost" size="sm" aria-expanded={open === item.id} onClick={() => setOpen(open === item.id ? null : item.id)}>
                            {open === item.id ? 'Hide' : 'Details'}
                          </Button>
                        </TD>
                      </TR>
                      {open === item.id && (
                        <tr>
                          <td colSpan={showTenant ? 7 : 6} className="bg-muted/40 px-3 py-3">
                            <div className="grid gap-3 md:grid-cols-2">
                              <div>
                                <p className="mb-1 text-xs font-medium text-muted-foreground">Before</p>
                                <pre className="max-h-64 overflow-auto rounded-md bg-card p-2 text-xs">{pretty(item.oldValues)}</pre>
                              </div>
                              <div>
                                <p className="mb-1 text-xs font-medium text-muted-foreground">After</p>
                                <pre className="max-h-64 overflow-auto rounded-md bg-card p-2 text-xs">{pretty(item.newValues)}</pre>
                              </div>
                            </div>
                            {item.correlationId && <p className="mt-2 text-xs text-muted-foreground">Correlation id: {item.correlationId}</p>}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </TBody>
              </Table>
              <Pagination page={data.page} pageSize={data.pageSize} totalCount={data.totalCount} onPageChange={setPage} onPageSizeChange={(size) => (setPageSize(size), setPage(1))} />
            </>
          )
        }
      </QueryState>
    </div>
  )
}
