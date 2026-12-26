import type { InvoiceListItem, PagedResult, PaymentView } from '@ims/shared'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { Link, NavLink } from 'react-router'
import { EmptyState, PageHeader, Pagination, QueryState } from '@/components/common'
import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button-variants'
import { Input, Select } from '@/components/ui/form'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { useCan } from '@/lib/access'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { formatMoney } from '../products/queries'
import { useFilters, useSearchBox } from '../inventory/hooks'
import { formatDate, formatDateTime } from '../inventory/queries'
import { invoiceStatusLabels, paymentKindLabels, paymentStatusLabels, paymentStatusVariant, salesKeys } from './queries'

export function SalesNav() {
  const { can } = useCan()
  const links = [
    { to: '/sales', label: 'Invoices', end: true, show: true },
    { to: '/sales/payments', label: 'Payments', end: false, show: true },
    { to: '/customers', label: 'Customers', end: false, show: can({ feature: 'CUSTOMERS', permission: 'customers.view' }) },
  ]
  return (
    <nav aria-label="Sales area" className="flex gap-1 overflow-x-auto border-b">
      {links
        .filter((link) => link.show)
        .map((link) => (
          <NavLink
            key={link.to}
            to={link.to}
            end={link.end}
            className={({ isActive }) =>
              cn('-mb-px border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap', isActive ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')
            }
          >
            {link.label}
          </NavLink>
        ))}
    </nav>
  )
}

export function InvoicesPage() {
  const { can } = useCan()
  const { params, update, page, pageSize, setPageSize } = useFilters()
  const { search, setSearch, q } = useSearchBox()
  const status = params.get('status') ?? ''
  const payment = params.get('payment') ?? ''
  const from = params.get('from') ?? ''
  const to = params.get('to') ?? ''
  const query = { q, status, payment, from, to, page, pageSize }
  const invoices = useQuery({
    queryKey: salesKeys.invoices(query),
    queryFn: () => {
      const search = new URLSearchParams({ page: String(page), pageSize: String(pageSize) })
      for (const [key, value] of Object.entries({ q, status, payment, from, to })) if (value) search.set(key, value)
      return api.getJson<PagedResult<InvoiceListItem>>(`/api/v1/sales/invoices?${search}`)
    },
    placeholderData: keepPreviousData,
  })

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader
        title="Invoices"
        description="Every bill issued. Issued invoices are never edited: they are cancelled, and both stay on record."
        actions={
          can({ permission: 'sales.invoice.create' }) && (
            <Link to="/billing" className={buttonVariants()}>
              <Plus aria-hidden /> New bill
            </Link>
          )
        }
      />
      <SalesNav />
      <div className="flex flex-wrap gap-2">
        <Input aria-label="Search invoices" placeholder="Invoice no., customer or phone" className="max-w-xs" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Select aria-label="Status" value={status} onChange={(e) => update({ status: e.target.value })}>
          <option value="">All invoices</option>
          <option value="posted">Issued</option>
          <option value="cancelled">Cancelled</option>
        </Select>
        <Select aria-label="Payment" value={payment} onChange={(e) => update({ payment: e.target.value })}>
          <option value="">Any payment</option>
          <option value="due">Money due</option>
          <option value="paid">Paid</option>
          <option value="partial">Part paid</option>
          <option value="unpaid">Unpaid</option>
        </Select>
        <Input type="date" aria-label="From" value={from} onChange={(e) => update({ from: e.target.value })} className="w-40" />
        <Input type="date" aria-label="To" value={to} onChange={(e) => update({ to: e.target.value })} className="w-40" />
      </div>
      <QueryState query={invoices}>
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState>No invoices match.</EmptyState>
          ) : (
            <>
              <Table>
                <THead>
                  <tr>
                    <TH>Invoice</TH>
                    <TH>Date</TH>
                    <TH>Customer</TH>
                    <TH className="text-right">Items</TH>
                    <TH className="text-right">Total</TH>
                    <TH className="text-right">Due</TH>
                    <TH>Status</TH>
                  </tr>
                </THead>
                <TBody>
                  {data.items.map((invoice) => (
                    <TR key={invoice.id}>
                      <TD>
                        <Link to={`/sales/invoices/${invoice.id}`} className="font-mono text-primary hover:underline">
                          {invoice.invoiceNo}
                        </Link>
                      </TD>
                      <TD title={formatDateTime(invoice.createdAt)}>{formatDate(invoice.invoiceDate)}</TD>
                      <TD>
                        {invoice.customerName ?? <span className="text-muted-foreground">Walk-in</span>}
                        {invoice.customerPhone && <div className="text-xs text-muted-foreground">{invoice.customerPhone}</div>}
                      </TD>
                      <TD className="text-right tabular-nums">{invoice.lineCount}</TD>
                      <TD className="text-right tabular-nums">{formatMoney(invoice.grandTotal)}</TD>
                      <TD className="text-right tabular-nums">{invoice.status === 'posted' && invoice.amountDue > 0 ? formatMoney(invoice.amountDue) : '—'}</TD>
                      <TD>
                        {invoice.status === 'cancelled' ? (
                          <Badge variant="neutral">{invoiceStatusLabels.cancelled}</Badge>
                        ) : (
                          <Badge variant={paymentStatusVariant[invoice.paymentStatus]}>{paymentStatusLabels[invoice.paymentStatus]}</Badge>
                        )}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
              <Pagination page={data.page} pageSize={data.pageSize} totalCount={data.totalCount} onPageChange={(p) => update({ page: String(p) })} onPageSizeChange={setPageSize} />
            </>
          )
        }
      </QueryState>
    </div>
  )
}

export function PaymentsPage() {
  const { params, update, page, pageSize, setPageSize } = useFilters()
  const from = params.get('from') ?? ''
  const to = params.get('to') ?? ''
  const payments = useQuery({
    queryKey: salesKeys.payments({ from, to, page, pageSize }),
    queryFn: () => {
      const search = new URLSearchParams({ page: String(page), pageSize: String(pageSize) })
      if (from) search.set('from', from)
      if (to) search.set('to', to)
      return api.getJson<PagedResult<PaymentView>>(`/api/v1/sales/payments?${search}`)
    },
    placeholderData: keepPreviousData,
  })
  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader title="Payments" description="Money received at the counter and from customers later, and refunds paid back." />
      <SalesNav />
      <div className="flex flex-wrap gap-2">
        <Input type="date" aria-label="From" value={from} onChange={(e) => update({ from: e.target.value })} className="w-40" />
        <Input type="date" aria-label="To" value={to} onChange={(e) => update({ to: e.target.value })} className="w-40" />
      </div>
      <QueryState query={payments}>{(data) => <PaymentsTable data={data} onPage={(p) => update({ page: String(p) })} onPageSize={setPageSize} />}</QueryState>
    </div>
  )
}

export function PaymentsTable({ data, onPage, onPageSize }: { data: PagedResult<PaymentView>; onPage: (page: number) => void; onPageSize?: (pageSize: number) => void }) {
  if (data.items.length === 0) return <EmptyState>No payments yet.</EmptyState>
  return (
    <>
      <Table>
        <THead>
          <tr>
            <TH>Receipt</TH>
            <TH>When</TH>
            <TH>Customer</TH>
            <TH>Method</TH>
            <TH>Applied to</TH>
            <TH className="text-right">Amount</TH>
          </tr>
        </THead>
        <TBody>
          {data.items.map((p) => (
            <TR key={p.id}>
              <TD>
                <span className="font-mono">{p.receiptNo}</span>
                {p.paymentKind !== 'receipt' && (
                  <Badge variant={p.paymentKind === 'refund' ? 'warning' : 'info'} className="ml-2">
                    {paymentKindLabels[p.paymentKind]}
                  </Badge>
                )}
              </TD>
              <TD>{formatDateTime(p.paymentDate)}</TD>
              <TD>
                {p.customerId ? (
                  <Link to={`/customers/${p.customerId}`} className="text-primary hover:underline">
                    {p.customerName}
                  </Link>
                ) : (
                  <span className="text-muted-foreground">Walk-in</span>
                )}
              </TD>
              <TD>
                {p.method}
                {p.reference && <div className="text-xs text-muted-foreground">{p.reference}</div>}
              </TD>
              <TD className="text-xs">
                {p.allocations.map((a) => (
                  <div key={a.invoiceId} className={cn(a.released && 'line-through text-muted-foreground')}>
                    <Link to={`/sales/invoices/${a.invoiceId}`} className="font-mono hover:underline">
                      {a.invoiceNo}
                    </Link>{' '}
                    {formatMoney(a.amount)}
                  </div>
                ))}
                {p.unallocated > 0 && <div className="text-muted-foreground">{formatMoney(p.unallocated)} as credit</div>}
              </TD>
              <TD className={cn('text-right tabular-nums', p.paymentKind === 'refund' && 'text-danger')}>
                {p.paymentKind === 'refund' ? '−' : ''}
                {formatMoney(p.amount)}
              </TD>
            </TR>
          ))}
        </TBody>
      </Table>
      <Pagination page={data.page} pageSize={data.pageSize} totalCount={data.totalCount} onPageChange={onPage} onPageSizeChange={onPageSize} />
    </>
  )
}
