import { formatMoney, type DeviceListItem, type SyncConflictListItem } from '@ims/shared'
import { Smartphone } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { EmptyState, PageHeader, Pagination, QueryState } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { Field, Textarea } from '@/components/ui/form'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { Tabs } from '@/components/ui/tabs'
import { useCan } from '@/lib/access'
import { errorMessage } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import {
  conflictLabels,
  type ConflictFilter,
  type DeviceFilter,
  operationLabels,
  useConflict,
  useConflicts,
  useDevices,
  useResolve,
  useRevokeDevice,
} from './queries'

/**
 * Offline sync (Phase 9 part B): work made on phones without internet that the server could not post by itself,
 * for a manager to accept or refuse, and the phones registered for offline billing.
 */
export function SyncPage() {
  const { has } = useCan()
  const [tab, setTab] = useState('problems')
  const items = [{ value: 'problems', label: 'Sync problems', content: <ProblemsTab /> }]
  if (has('devices.manage')) items.push({ value: 'phones', label: 'Phones', content: <PhonesTab /> })
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <PageHeader
        title="Offline sync"
        description="Bills, payments and customers made on phones without internet. Most are posted by themselves; the ones here need your decision."
        actions={
          has('settings.manage') && (
            <Link to="/settings#offline" className="text-sm text-primary hover:underline">
              Offline settings
            </Link>
          )
        }
      />
      <Tabs label="Offline sync" items={items} value={tab} onValueChange={setTab} />
    </div>
  )
}

const statusBadge: Record<string, { label: string; variant: 'warning' | 'success' | 'danger' | 'neutral' }> = {
  conflict: { label: 'Needs decision', variant: 'warning' },
  resolved: { label: 'Decided', variant: 'neutral' },
  rejected: { label: 'Not valid', variant: 'danger' },
}

function ProblemsTab() {
  const [status, setStatus] = useState<ConflictFilter>('open')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [openId, setOpenId] = useState<string | null>(null)
  const list = useConflicts({ status, page, pageSize })
  const filters: { value: ConflictFilter; label: string }[] = [
    { value: 'open', label: 'Needs decision' },
    { value: 'resolved', label: 'Decided' },
    { value: 'rejected', label: 'Not valid' },
    { value: 'all', label: 'All' },
  ]
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
        {filters.map((f) => (
          <Button key={f.value} size="sm" variant={status === f.value ? 'default' : 'outline'} aria-pressed={status === f.value} onClick={() => (setStatus(f.value), setPage(1))}>
            {f.label}
          </Button>
        ))}
      </div>
      <QueryState query={list}>
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState>{status === 'open' ? 'Nothing waits for a decision. Offline work was posted by itself.' : 'Nothing here.'}</EmptyState>
          ) : (
            <>
              <Card>
                <CardContent className="p-0">
                  <Table>
                    <THead>
                      <TR>
                        <TH>What</TH>
                        <TH>Problem</TH>
                        <TH>Phone and user</TH>
                        <TH>Made on the phone</TH>
                        <TH className="text-right">Amount</TH>
                        <TH>Status</TH>
                      </TR>
                    </THead>
                    <TBody>
                      {data.items.map((c) => (
                        <TR key={c.id}>
                          <TD>
                            <button type="button" className="text-left text-primary hover:underline" onClick={() => setOpenId(c.id)}>
                              {c.summary}
                            </button>
                          </TD>
                          <TD>{c.type ? conflictLabels[c.type].label : '—'}</TD>
                          <TD>
                            {c.deviceName} ({c.seriesCode})
                            <div className="text-xs text-muted-foreground">{c.userName}</div>
                          </TD>
                          <TD>{formatDateTime(c.deviceCreatedAt)}</TD>
                          <TD className="text-right">{formatMoney(c.amount)}</TD>
                          <TD>
                            <StatusBadge item={c} />
                          </TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                </CardContent>
              </Card>
              <Pagination page={data.page} pageSize={data.pageSize} totalCount={data.totalCount} onPageChange={setPage} onPageSizeChange={(size) => (setPageSize(size), setPage(1))} />
            </>
          )
        }
      </QueryState>
      {openId && <ConflictDialog id={openId} onClose={() => setOpenId(null)} />}
    </div>
  )
}

function StatusBadge({ item }: { item: SyncConflictListItem }) {
  if (item.status === 'resolved') {
    return <Badge variant={item.resolution === 'accepted' ? 'success' : 'neutral'}>{item.resolution === 'accepted' ? 'Accepted' : 'Refused'}</Badge>
  }
  const badge = statusBadge[item.status] ?? { label: item.status, variant: 'neutral' as const }
  return <Badge variant={badge.variant}>{badge.label}</Badge>
}

/** One held operation: what the phone sent, why it was held, and accept or refuse with a note. */
function ConflictDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const view = useConflict(id)
  const resolve = useResolve()
  const [notes, setNotes] = useState('')
  const item = view.data?.item
  const open = item?.status === 'conflict'
  const help = item?.type ? conflictLabels[item.type] : null
  const decide = (accept: boolean) => resolve.mutate({ id, accept, notes }, { onSuccess: onClose })
  return (
    <Dialog
      open
      onClose={onClose}
      title={item?.summary ?? 'Sync problem'}
      description={item ? `${operationLabels[item.operation]} from ${item.deviceName} by ${item.userName}, ${formatDateTime(item.deviceCreatedAt)}.` : undefined}
      footer={
        open ? (
          <>
            <Button variant="outline" onClick={() => decide(false)} disabled={resolve.isPending}>
              Refuse
            </Button>
            {item.type !== 'blocked' && (
              <Button onClick={() => decide(true)} disabled={resolve.isPending}>
                {resolve.isPending ? 'Saving…' : 'Accept and post'}
              </Button>
            )}
          </>
        ) : (
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        )
      }
    >
      <QueryState query={view}>
        {(data) => (
          <div className="space-y-3 text-sm">
            <Alert variant={data.item.status === 'rejected' ? 'error' : 'info'}>{data.item.message || 'Held for a decision.'}</Alert>
            {data.details && <Details details={data.details} />}
            {data.warnings.length > 0 && (
              <ul className="list-disc pl-5 text-muted-foreground">
                {data.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            )}
            {data.item.status === 'resolved' && (
              <p>
                {data.item.resolution === 'accepted' ? 'Accepted' : 'Refused'} by {data.item.resolvedBy ?? '—'} on {formatDateTime(data.item.resolvedAt)}
                {data.item.resultNumber && <> as {data.item.resultNumber}</>}.{data.item.resolutionNotes && <> Note: {data.item.resolutionNotes}</>}
              </p>
            )}
            {open && help?.accept && <p className="text-muted-foreground">Accept: {help.accept} Refuse: nothing is posted, and the phone shows your note.</p>}
            {open && (
              <Field label="Note for the phone user (optional)">
                {(props) => <Textarea {...props} rows={2} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />}
              </Field>
            )}
            {resolve.error && <Alert variant="error">{errorMessage(resolve.error)}</Alert>}
          </div>
        )}
      </QueryState>
    </Dialog>
  )
}

/** The server's details of a problem (short stock per product, credit figures), as a small list. */
function Details({ details }: { details: Record<string, unknown> }) {
  const rows = Object.entries(details).filter(([, v]) => v !== null && typeof v !== 'object')
  const shortages = Array.isArray(details.shortages) ? (details.shortages as Record<string, unknown>[]) : []
  if (rows.length === 0 && shortages.length === 0) return null
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{k.replace(/([A-Z])/g, ' $1').toLowerCase()}</dt>
          <dd>{String(v)}</dd>
        </div>
      ))}
      {shortages.map((s, i) => (
        <div key={i} className="contents">
          <dt className="text-muted-foreground">{String(s.productName ?? s.name ?? 'Product')}</dt>
          <dd>
            needs {String(s.required ?? s.requested ?? '—')}, has {String(s.available ?? '—')}
          </dd>
        </div>
      ))}
    </dl>
  )
}

function PhonesTab() {
  const [status, setStatus] = useState<DeviceFilter>('active')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [revoking, setRevoking] = useState<DeviceListItem | null>(null)
  const list = useDevices({ status, page, pageSize }, true)
  const revoke = useRevokeDevice()
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
        {(['active', 'revoked', 'all'] as const).map((s) => (
          <Button key={s} size="sm" variant={status === s ? 'default' : 'outline'} aria-pressed={status === s} onClick={() => (setStatus(s), setPage(1))}>
            {s === 'active' ? 'In use' : s === 'revoked' ? 'Switched off' : 'All'}
          </Button>
        ))}
      </div>
      <QueryState query={list}>
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState>No phones yet. A phone is added when someone switches on offline billing in the mobile app.</EmptyState>
          ) : (
            <>
              <Card>
                <CardContent className="p-0">
                  <Table>
                    <THead>
                      <TR>
                        <TH>Phone</TH>
                        <TH>Bill series</TH>
                        <TH>Last used by</TH>
                        <TH>Last sync</TH>
                        <TH className="text-right">Offline bills</TH>
                        <TH className="text-right">Waiting</TH>
                        <TH />
                      </TR>
                    </THead>
                    <TBody>
                      {data.items.map((d) => (
                        <TR key={d.id}>
                          <TD>
                            <span className="flex items-center gap-2">
                              <Smartphone className="size-4 text-muted-foreground" aria-hidden />
                              {d.name}
                            </span>
                            <div className="text-xs text-muted-foreground">
                              {d.platform === 'ios' ? 'iPhone' : 'Android'}
                              {d.appVersion && ` · app ${d.appVersion}`} · added by {d.registeredBy}
                            </div>
                          </TD>
                          <TD>{d.seriesCode}</TD>
                          <TD>{d.lastUser ?? '—'}</TD>
                          <TD>{formatDateTime(d.lastSyncAt)}</TD>
                          <TD className="text-right">{d.offlineBills}</TD>
                          <TD className="text-right">{d.openConflicts > 0 ? <Badge variant="warning">{d.openConflicts}</Badge> : 0}</TD>
                          <TD className="text-right">
                            {d.revokedAt ? (
                              <span className="text-xs text-muted-foreground">Switched off {formatDateTime(d.revokedAt)}</span>
                            ) : (
                              <Button size="sm" variant="outline" onClick={() => setRevoking(d)}>
                                Switch off
                              </Button>
                            )}
                          </TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                </CardContent>
              </Card>
              <Pagination page={data.page} pageSize={data.pageSize} totalCount={data.totalCount} onPageChange={setPage} onPageSizeChange={(size) => (setPageSize(size), setPage(1))} />
            </>
          )
        }
      </QueryState>
      {revoking && (
        <Dialog
          open
          onClose={() => setRevoking(null)}
          title={`Switch off ${revoking.name}?`}
          description="Use this for a lost or replaced phone. It can no longer bill offline. Work it made before now still reaches you here; later work is refused. This cannot be undone. To use the phone again, reinstall the app: it gets a new bill series."
          footer={
            <>
              <Button variant="outline" onClick={() => setRevoking(null)}>
                Keep it
              </Button>
              <Button variant="danger" disabled={revoke.isPending} onClick={() => revoke.mutate(revoking.id, { onSuccess: () => setRevoking(null) })}>
                {revoke.isPending ? 'Switching off…' : 'Switch off'}
              </Button>
            </>
          }
        >
          {revoke.error && <Alert variant="error">{errorMessage(revoke.error)}</Alert>}
        </Dialog>
      )}
    </div>
  )
}
