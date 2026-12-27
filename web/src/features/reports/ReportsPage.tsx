import type { CustomerListItem, PagedResult, ReportCatalogView, ReportInfo, ReportResult } from '@ims/shared'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, BarChart3, Printer, X } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { EmptyState, PageHeader, Pagination, QueryState, Spinner } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input, Select } from '@/components/ui/form'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { ReportExportButtons } from '@/components/ExportButtons'
import { allows, useMeContext } from '@/lib/access'
import { api, errorMessage } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useDebounced, useFilters, useSearchBox } from '../inventory/hooks'
import { formatDate, formatDateTime } from '../inventory/queries'
import { datePresets, formatReportValue, isNumeric, linkFor, useReport, useReportCatalog } from './queries'
import { OnlyMineNote, WhoToggle } from './WhoToggle'

/** Reports grouped as the catalogue groups them: Sales, Customers, Stock, Product performance, Tax. */
export function ReportsPage() {
  const catalogue = useReportCatalog()
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader
        title="Reports"
        description="Figures from your bills and stock records, for the branches you work in. Purchase, supplier and profit-and-loss reports come with Purchases and Finance."
      />
      <QueryState query={catalogue}>
        {(data) =>
          data.reports.length === 0 ? (
            <EmptyState>No reports are available to you. Ask the owner for report access.</EmptyState>
          ) : (
            <div className="space-y-6">
              {groups(data).map(([group, reports]) => (
                <section key={group} aria-labelledby={`group-${group}`} className="space-y-2">
                  <h2 id={`group-${group}`} className="text-sm font-semibold tracking-wide text-muted-foreground uppercase">
                    {group}
                  </h2>
                  <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {reports.map((report) => (
                      <li key={report.code}>
                        <Link
                          to={`/reports/${report.code}`}
                          className="flex h-full gap-3 rounded-lg border bg-card p-4 transition-colors hover:border-primary hover:bg-muted/40"
                        >
                          <BarChart3 className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
                          <span className="space-y-1">
                            <span className="block font-medium">{report.name}</span>
                            <span className="block text-sm text-muted-foreground">{report.description}</span>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )
        }
      </QueryState>
    </div>
  )
}

function groups(catalogue: ReportCatalogView): [string, ReportInfo[]][] {
  const byGroup = new Map<string, ReportInfo[]>()
  for (const report of catalogue.reports) byGroup.set(report.group, [...(byGroup.get(report.group) ?? []), report])
  return [...byGroup.entries()]
}

/** One report: its filters (kept in the address), headline figures, the table with totals, notes and print. */
export function ReportPage() {
  const { reportCode = '' } = useParams()
  const catalogue = useReportCatalog()
  return (
    <QueryState query={catalogue}>
      {(data) => {
        const info = data.reports.find((r) => r.code === reportCode)
        return info ? (
          <ReportView key={info.code} info={info} catalogue={data} />
        ) : (
          <div className="mx-auto max-w-3xl space-y-4">
            <BackLink />
            <Alert variant="error">This report is not available to you.</Alert>
          </div>
        )
      }}
    </QueryState>
  )
}

function BackLink() {
  return (
    <Link to="/reports" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground print:hidden">
      <ArrowLeft className="size-4" aria-hidden /> All reports
    </Link>
  )
}

const dayChoices = [7, 30, 60, 90, 180, 365]
const pageSizes = ['100', '500', '1000']

function ReportView({ info, catalogue }: { info: ReportInfo; catalogue: ReportCatalogView }) {
  const { data: me } = useMeContext()
  const { params, update, page } = useFilters()
  const { search, setSearch, q } = useSearchBox()
  const has = (filter: string) => info.filters.includes(filter as ReportInfo['filters'][number])
  const value = (key: string) => params.get(key) ?? ''
  const pageSize = pageSizes.includes(value('pageSize')) ? value('pageSize') : '100'

  const query = new URLSearchParams()
  const take = (key: string, filter: string, current = value(key)) => {
    if (has(filter) && current) query.set(key, current)
  }
  take('from', 'dates')
  take('to', 'dates')
  take('warehouseId', 'warehouse')
  take('categoryId', 'category')
  take('customerId', 'customer')
  take('days', 'days')
  take('q', 'search', q)
  take('who', 'who', catalogue.canSeeEveryone ? value('who') : '')
  if (page > 1) query.set('page', String(page))
  query.set('pageSize', pageSize)

  const needsCustomer = has('customer') && !value('customerId')
  const report = useReport(info.code, query.toString(), !needsCustomer)
  const warehouse = catalogue.warehouses.find((w) => w.id === value('warehouseId'))
  // Export needs Advanced Reports for the business and reports.export for the user (the server checks both).
  const canExport = allows(me, { feature: 'ADVANCED_REPORTS', permission: 'reports.export' })

  return (
    <div className="report-sheet mx-auto max-w-7xl space-y-4">
      <BackLink />
      <PageHeader
        title={info.name}
        description={<span className="print:hidden">{info.description}</span>}
        actions={
          <span className="flex flex-wrap items-center gap-2 print:hidden">
            {canExport && <ReportExportButtons code={info.code} query={query} disabled={!report.data} />}
            <Button variant="outline" onClick={() => window.print()} disabled={!report.data}>
              <Printer aria-hidden /> Print
            </Button>
          </span>
        }
      />

      <div className="flex flex-wrap items-end gap-2 print:hidden" role="group" aria-label="Report filters">
        {has('who') &&
          (catalogue.canSeeEveryone ? (
            <WhoToggle value={value('who') === 'mine' ? 'mine' : 'all'} onChange={(who) => update({ who: who === 'all' ? '' : who })} />
          ) : (
            <OnlyMineNote />
          ))}
        {has('dates') && (
          <>
            <Input type="date" aria-label="From" value={value('from') || report.data?.from || ''} onChange={(e) => update({ from: e.target.value })} className="w-40" />
            <Input type="date" aria-label="To" value={value('to') || report.data?.to || ''} onChange={(e) => update({ to: e.target.value })} className="w-40" />
            <div className="flex flex-wrap gap-1">
              {datePresets().map((preset) => (
                <Button key={preset.label} type="button" variant="ghost" size="sm" onClick={() => update({ from: preset.from, to: preset.to })}>
                  {preset.label}
                </Button>
              ))}
            </div>
          </>
        )}
        {has('days') && (
          <Select aria-label="Look back" value={value('days') || String(info.defaultDays ?? 30)} onChange={(e) => update({ days: e.target.value })}>
            {dayChoices.map((days) => (
              <option key={days} value={days}>
                Last {days} days
              </option>
            ))}
          </Select>
        )}
        {has('warehouse') && catalogue.warehouses.length > 1 && (
          <Select aria-label="Warehouse" value={value('warehouseId')} onChange={(e) => update({ warehouseId: e.target.value })}>
            <option value="">All my warehouses</option>
            {catalogue.warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </Select>
        )}
        {has('category') && catalogue.categories.length > 0 && (
          <Select aria-label="Category" value={value('categoryId')} onChange={(e) => update({ categoryId: e.target.value })}>
            <option value="">All categories</option>
            {catalogue.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        )}
        {has('search') && (
          <Input aria-label="Search products" placeholder="Product, SKU or barcode" className="w-56" value={search} onChange={(e) => setSearch(e.target.value)} />
        )}
        {has('customer') && (
          <CustomerFilter
            selected={value('customerId') ? (report.data?.subject ?? 'Selected customer') : null}
            onPick={(id) => update({ customerId: id })}
          />
        )}
      </div>

      {needsCustomer ? (
        <EmptyState>Choose a customer to see their ledger.</EmptyState>
      ) : report.isPending ? (
        <Spinner />
      ) : report.error || !report.data ? (
        <Alert variant="error">{errorMessage(report.error)}</Alert>
      ) : (
        <ReportBody
          result={report.data}
          business={me?.tenant?.displayName}
          place={warehouse?.name}
          onPage={(next) => update({ page: String(next) })}
          pageSize={pageSize}
          onPageSize={(size) => update({ pageSize: size === '100' ? '' : size })}
        />
      )}
    </div>
  )
}

function periodText(result: ReportResult): string | null {
  if (result.days) return `Last ${result.days} days: ${formatDate(result.from)} – ${formatDate(result.to)}`
  if (result.from && result.to) return result.from === result.to ? formatDate(result.from) : `${formatDate(result.from)} – ${formatDate(result.to)}`
  if (result.to) return `As on ${formatDate(result.to)}`
  return null
}

function ReportBody({
  result,
  business,
  place,
  onPage,
  pageSize,
  onPageSize,
}: {
  result: ReportResult
  business: string | undefined
  place: string | undefined
  onPage: (page: number) => void
  pageSize: string
  onPageSize: (size: string) => void
}) {
  const period = periodText(result)
  const first = (result.page - 1) * result.pageSize + 1
  const last = first + result.rows.length - 1
  return (
    <div className="space-y-4">
      <div className="space-y-0.5 text-sm">
        <p className="hidden font-semibold print:block">{business}</p>
        {result.subject && <p className="font-medium">{result.subject}</p>}
        <p className="text-muted-foreground">
          {[period, place].filter(Boolean).join(' · ')}
          <span className="hidden print:inline"> · printed {formatDateTime(result.generatedAt)}</span>
        </p>
      </div>

      {result.summary.length > 0 && (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Summary">
          {result.summary.map((figure) => (
            <li key={figure.label}>
              <Card className="print:border print:shadow-none">
                <CardContent className="space-y-1 p-4">
                  <p className="text-xs text-muted-foreground">{figure.label}</p>
                  <p className="text-lg font-semibold tabular-nums">{formatReportValue(figure.value, figure.type)}</p>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {result.rows.length === 0 ? (
        <EmptyState>Nothing to show for these filters.</EmptyState>
      ) : (
        <Table aria-label={result.name} className="print:text-[8pt]">
          <THead>
            <tr>
              {result.columns.map((column) => (
                <TH key={column.key} className={cn(isNumeric(column.type) && 'text-right')}>
                  {column.label}
                </TH>
              ))}
            </tr>
          </THead>
          <TBody>
            {result.rows.map((row, index) => (
              <TR key={index}>
                {result.columns.map((column) => {
                  const text = formatReportValue(row[column.key], column.type)
                  const to = linkFor(column.link, row)
                  return (
                    <TD key={column.key} className={cn(isNumeric(column.type) && 'text-right tabular-nums whitespace-nowrap')}>
                      {to && text ? (
                        <Link to={to} className="text-primary hover:underline print:text-inherit print:no-underline">
                          {text}
                        </Link>
                      ) : (
                        text
                      )}
                    </TD>
                  )
                })}
              </TR>
            ))}
          </TBody>
          {result.totals && (
            <tfoot className="border-t-2 bg-muted/50 font-semibold">
              <tr>
                {result.columns.map((column, index) => {
                  const total = result.totals?.[column.key]
                  return (
                    <TD key={column.key} className={cn(isNumeric(column.type) && 'text-right tabular-nums whitespace-nowrap')}>
                      {index === 0 ? 'Total' : total === undefined ? '' : formatReportValue(total, column.type)}
                    </TD>
                  )
                })}
              </tr>
            </tfoot>
          )}
        </Table>
      )}

      {result.totalCount > result.pageSize && (
        <p className="hidden text-xs print:block">
          Rows {first}–{last} of {result.totalCount}. Totals cover all rows.
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <div className="min-w-60 flex-1">
          {result.totalCount > result.pageSize && <Pagination page={result.page} pageSize={result.pageSize} totalCount={result.totalCount} onPageChange={onPage} />}
        </div>
        {result.totalCount > 100 && (
          <Select aria-label="Rows per page" value={pageSize} onChange={(e) => onPageSize(e.target.value)}>
            {pageSizes.map((size) => (
              <option key={size} value={size}>
                {size} rows a page
              </option>
            ))}
          </Select>
        )}
      </div>

      {result.notes.length > 0 && (
        <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
          {result.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Search customers by name, phone or code and pick one. */
function CustomerFilter({ selected, onPick }: { selected: string | null; onPick: (id: string) => void }) {
  const [term, setTerm] = useState('')
  const q = useDebounced(term.trim())
  const matches = useQuery({
    queryKey: ['reports', 'customers', q],
    queryFn: () => api.getJson<PagedResult<CustomerListItem>>(`/api/v1/customers?${new URLSearchParams({ q, pageSize: '8' })}`),
    enabled: q.length > 0,
  })

  if (selected) {
    return (
      <div className="flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm">
        <span className="font-medium">{selected}</span>
        <Button type="button" variant="ghost" size="icon" onClick={() => onPick('')} aria-label="Choose another customer">
          <X aria-hidden />
        </Button>
      </div>
    )
  }

  return (
    <div className="relative w-72">
      <Input aria-label="Customer" placeholder="Search customer by name or phone" value={term} onChange={(e) => setTerm(e.target.value)} />
      {q.length > 0 && (
        <ul className="absolute z-10 mt-1 w-full rounded-md border bg-card shadow-md" aria-label="Matching customers">
          {matches.isPending ? (
            <li className="px-3 py-2 text-sm text-muted-foreground">Searching…</li>
          ) : (matches.data?.items.length ?? 0) === 0 ? (
            <li className="px-3 py-2 text-sm text-muted-foreground">No customer matches.</li>
          ) : (
            matches.data?.items.map((customer) => (
              <li key={customer.id}>
                <button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-muted" onClick={() => onPick(customer.id)}>
                  {customer.name}
                  {customer.phone && <span className="text-muted-foreground"> · {customer.phone}</span>}
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  )
}
