import type { CustomerLedgerView, CustomerListItem, CustomerRequest, CustomerType, CustomerView, PagedResult, WhatsAppStatusView } from '@ims/shared'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, IndianRupee, MessageCircle, Plus } from 'lucide-react'
import { type FormEvent, type ReactNode, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { EmptyState, PageHeader, Pagination, QueryState } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { buttonVariants } from '@/components/ui/button-variants'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, Input, Select } from '@/components/ui/form'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { useCan } from '@/lib/access'
import { api, errorCode, errorMessage } from '@/lib/api'
import { gstStates } from '@/lib/india'
import { cn } from '@/lib/utils'
import { fieldErrors, formatMoney, parseAmount } from '../products/queries'
import { useFilters, useSearchBox } from '../inventory/hooks'
import { formatDateTime } from '../inventory/queries'
import { CollectPaymentDialog } from './CollectPaymentDialog'
import { SalesNav } from './InvoicesPage'
import { WhatsAppLinkButton } from './ShareBill'
import { dueReminderMessage } from './share'
import { balanceText, customerKeys, customerTypeLabels, ledgerTypeLabels, useMessaging, useWhatsAppSettings } from './queries'

export function CustomersPage() {
  const { can } = useCan()
  const { params, update, page, pageSize, setPageSize } = useFilters()
  const { search, setSearch, q } = useSearchBox()
  const status = params.get('status') ?? ''
  const due = params.get('due') === 'true'
  const customers = useQuery({
    queryKey: customerKeys.list({ q, status, due, page, pageSize }),
    queryFn: () => {
      const search = new URLSearchParams({ page: String(page), pageSize: String(pageSize) })
      if (q) search.set('q', q)
      if (status) search.set('status', status)
      if (due) search.set('due', 'true')
      return api.getJson<PagedResult<CustomerListItem>>(`/api/v1/customers?${search}`)
    },
    placeholderData: keepPreviousData,
  })
  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader
        title="Customers"
        description="Customer accounts: what each one owes or has paid in advance. Customers are deactivated, never deleted."
        actions={
          can({ permission: 'customers.manage' }) && (
            <Link to="/customers/new" className={buttonVariants()}>
              <Plus aria-hidden /> New customer
            </Link>
          )
        }
      />
      {can({ feature: 'SALES', permission: 'sales.view' }) && <SalesNav />}
      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label="Search customers" placeholder="Name, phone, code or GSTIN" className="max-w-xs" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Select aria-label="Status" value={status} onChange={(e) => update({ status: e.target.value })}>
          <option value="">Active</option>
          <option value="inactive">Inactive</option>
          <option value="all">All</option>
        </Select>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={due} onChange={(e) => update({ due: e.target.checked ? 'true' : '' })} /> Only those who owe
        </label>
      </div>
      <QueryState query={customers}>
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState>No customers match.</EmptyState>
          ) : (
            <>
              <Table>
                <THead>
                  <tr>
                    <TH>Customer</TH>
                    <TH>Phone</TH>
                    <TH>Type</TH>
                    <TH className="text-right">Credit limit</TH>
                    <TH className="text-right">Balance</TH>
                  </tr>
                </THead>
                <TBody>
                  {data.items.map((c) => (
                    <TR key={c.id}>
                      <TD>
                        <Link to={`/customers/${c.id}`} className="text-primary hover:underline">
                          {c.name}
                        </Link>
                        {!c.isActive && <Badge className="ml-2">Inactive</Badge>}
                        <div className="text-xs text-muted-foreground">{[c.code, c.gstin].filter(Boolean).join(' · ')}</div>
                      </TD>
                      <TD>{c.phone ?? '—'}</TD>
                      <TD>{customerTypeLabels[c.customerType]}</TD>
                      <TD className="text-right tabular-nums">{c.creditLimit === null ? 'Cash only' : formatMoney(c.creditLimit)}</TD>
                      <TD className={cn('text-right tabular-nums', c.balance > 0 && 'text-danger', c.balance < 0 && 'text-success')}>{balanceText(c.balance, formatMoney)}</TD>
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

export function CustomerDetailPage() {
  const { customerId = 'new' } = useParams()
  const creating = customerId === 'new'
  const customer = useQuery({
    queryKey: customerKeys.detail(customerId),
    queryFn: () => api.getJson<CustomerView>(`/api/v1/customers/${customerId}`),
    enabled: !creating,
  })
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      {creating ? <CustomerEditor customer={null} /> : <QueryState query={customer}>{(data) => <Existing customer={data} />}</QueryState>}
    </div>
  )
}

function Existing({ customer }: { customer: CustomerView }) {
  const { can, context: me } = useCan()
  const whatsApp = useWhatsAppSettings()
  const messaging = useMessaging()
  const remind = useMutation({
    mutationFn: () => api.send<WhatsAppStatusView>('POST', `/api/v1/customers/${customer.id}/whatsapp-reminder`, { to: null }),
  })
  const [collecting, setCollecting] = useState(false)
  return (
    <>
      <CustomerEditor
        key={customer.version}
        customer={customer}
        actions={
          <>
            {customer.balance > 0 &&
              (messaging?.whatsAppReminders && can({ permission: 'sales.payment.collect' }) ? (
                <Button variant="outline" onClick={() => remind.mutate()} disabled={remind.isPending || remind.isSuccess}>
                  <MessageCircle aria-hidden /> {remind.isSuccess ? 'Reminder sent' : remind.isPending ? 'Sending…' : 'Remind on WhatsApp'}
                </Button>
              ) : (
                <WhatsAppLinkButton
                  phone={customer.phone}
                  label="Remind on WhatsApp"
                  text={dueReminderMessage(me?.tenant?.displayName ?? '', customer.name, customer.balance, whatsApp)}
                />
              ))}
            {customer.isActive && can({ feature: 'SALES', permission: 'sales.payment.collect' }) && (
              <Button onClick={() => setCollecting(true)}>
                <IndianRupee aria-hidden /> Receive payment
              </Button>
            )}
          </>
        }
      />
      {remind.error && <Alert variant="error">{errorMessage(remind.error)}</Alert>}
      <Ledger customer={customer} />
      {collecting && <CollectPaymentDialog customerId={customer.id} customerName={customer.name} customerPhone={customer.phone} suggested={Math.max(0, customer.balance)} onClose={() => setCollecting(false)} />}
    </>
  )
}

function CustomerEditor({ customer, actions }: { customer: CustomerView | null; actions?: ReactNode }) {
  const { can } = useCan()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const canEdit = can({ permission: 'customers.manage' })
  const canLimit = can({ permission: 'customers.credit_limit.manage' })
  const save = useMutation({
    mutationFn: (body: CustomerRequest) =>
      customer ? api.send<CustomerView>('PUT', `/api/v1/customers/${customer.id}`, body) : api.send<CustomerView>('POST', '/api/v1/customers', body),
    onSuccess: (saved) => {
      queryClient.setQueryData(customerKeys.detail(saved.id), saved)
      void queryClient.invalidateQueries({ queryKey: customerKeys.all })
      if (!customer) void navigate(`/customers/${saved.id}`, { replace: true })
    },
  })
  const errors = fieldErrors(save.error)
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const text = (name: string) => String(form.get(name) ?? '').trim() || null
    const limit = parseAmount(form.get('creditLimit'))
    const opening = parseAmount(form.get('openingBalance'))
    save.mutate({
      code: text('code'),
      name: text('name') ?? '',
      phone: text('phone'),
      email: text('email'),
      gstin: text('gstin'),
      stateCode: text('stateCode'),
      addressLine1: text('addressLine1'),
      addressLine2: text('addressLine2'),
      city: text('city'),
      postalCode: text('postalCode'),
      customerType: (text('customerType') ?? 'retail') as CustomerType,
      creditLimit: canLimit ? limit : (customer?.creditLimit ?? null),
      openingBalance: customer ? customer.openingBalance : opening,
      isActive: customer ? form.get('isActive') === 'on' : true,
      version: customer?.version,
    })
  }
  const value = (v: string | null | undefined) => v ?? ''
  return (
    <>
      <PageHeader
        title={customer ? customer.name : 'New customer'}
        description={customer ? `${balanceText(customer.balance, formatMoney)}${customer.unusedCredit > 0 ? ` · ${formatMoney(customer.unusedCredit)} unused advance` : ''}` : undefined}
        actions={
          <>
            <Link to="/customers" className={buttonVariants({ variant: 'outline' })}>
              <ArrowLeft aria-hidden /> Back
            </Link>
            {actions}
          </>
        }
      />
      <Card>
        <CardContent className="pt-6">
          <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
            <fieldset disabled={!canEdit || save.isPending} className="contents">
              <Field label="Name" error={errors.name}>
                {(props) => <Input {...props} name="name" defaultValue={value(customer?.name)} required maxLength={200} autoFocus={!customer} />}
              </Field>
              <Field label="Phone" error={errors.phone}>
                {(props) => <Input {...props} name="phone" inputMode="tel" defaultValue={value(customer?.phone)} />}
              </Field>
              <Field label="GSTIN" hint="For business customers; sets the state automatically." error={errors.gstin}>
                {(props) => <Input {...props} name="gstin" defaultValue={value(customer?.gstin)} maxLength={15} className="uppercase" />}
              </Field>
              <Field label="State (place of supply)" error={errors.stateCode}>
                {(props) => (
                  <Select {...props} name="stateCode" defaultValue={value(customer?.stateCode)}>
                    <option value="">Same as the shop</option>
                    {gstStates.map((s) => (
                      <option key={s.code} value={s.code}>
                        {s.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Type" error={errors.customerType}>
                {(props) => (
                  <Select {...props} name="customerType" defaultValue={customer?.customerType ?? 'retail'}>
                    {Object.entries(customerTypeLabels).map(([code, label]) => (
                      <option key={code} value={code}>
                        {label}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Code (optional)" error={errors.code}>
                {(props) => <Input {...props} name="code" defaultValue={value(customer?.code)} maxLength={20} className="uppercase" />}
              </Field>
              <Field label="Email" error={errors.email}>
                {(props) => <Input {...props} name="email" type="email" defaultValue={value(customer?.email)} />}
              </Field>
              <Field label="Address" error={errors.addressLine1}>
                {(props) => <Input {...props} name="addressLine1" defaultValue={value(customer?.addressLine1)} maxLength={200} />}
              </Field>
              <Field label="Address line 2" error={errors.addressLine2}>
                {(props) => <Input {...props} name="addressLine2" defaultValue={value(customer?.addressLine2)} maxLength={200} />}
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label="City" error={errors.city}>
                  {(props) => <Input {...props} name="city" defaultValue={value(customer?.city)} maxLength={100} />}
                </Field>
                <Field label="PIN code" error={errors.postalCode}>
                  {(props) => <Input {...props} name="postalCode" inputMode="numeric" defaultValue={value(customer?.postalCode)} maxLength={6} />}
                </Field>
              </div>
              <Field label="Credit limit, ₹" hint={canLimit ? 'Empty: cash only. Sales on credit stop at this balance.' : 'Only a manager can change the credit limit.'} error={errors.creditLimit}>
                {(props) => <Input {...props} name="creditLimit" inputMode="decimal" defaultValue={customer?.creditLimit ?? ''} disabled={!canLimit} />}
              </Field>
              {!customer && (
                <Field label="Opening balance, ₹" hint="What they owe from before (negative for an advance). Cannot change later." error={errors.openingBalance}>
                  {(props) => <Input {...props} name="openingBalance" inputMode="decimal" />}
                </Field>
              )}
              {customer && (
                <label className="flex items-center gap-2 self-end text-sm">
                  <input type="checkbox" name="isActive" defaultChecked={customer.isActive} /> Active (inactive customers cannot be billed)
                </label>
              )}
            </fieldset>
            {save.error && Object.keys(errors).length === 0 && (
              <Alert variant="error" className="sm:col-span-2">
                {errorCode(save.error) === 'concurrent_edit' ? 'Someone else changed this customer. Reload the page and try again.' : errorMessage(save.error)}
              </Alert>
            )}
            {save.isSuccess && customer && <Alert variant="success" className="sm:col-span-2">Saved.</Alert>}
            {canEdit && (
              <div className="sm:col-span-2">
                <Button type="submit" disabled={save.isPending}>
                  {save.isPending ? 'Saving…' : customer ? 'Save changes' : 'Add customer'}
                </Button>
              </div>
            )}
          </form>
        </CardContent>
      </Card>
    </>
  )
}

function Ledger({ customer }: { customer: CustomerView }) {
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const ledger = useQuery({
    queryKey: customerKeys.ledger(customer.id, { page, pageSize, v: customer.version }),
    queryFn: () => api.getJson<CustomerLedgerView>(`/api/v1/customers/${customer.id}/ledger?page=${page}&pageSize=${pageSize}`),
    placeholderData: keepPreviousData,
  })
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Account</CardTitle>
      </CardHeader>
      <CardContent>
        <QueryState query={ledger}>
          {(data) =>
            data.entries.items.length === 0 ? (
              <EmptyState>No entries yet.</EmptyState>
            ) : (
              <>
                <Table>
                  <THead>
                    <tr>
                      <TH>When</TH>
                      <TH>Entry</TH>
                      <TH>Reference</TH>
                      <TH className="text-right">Debit</TH>
                      <TH className="text-right">Credit</TH>
                      <TH className="text-right">Balance</TH>
                    </tr>
                  </THead>
                  <TBody>
                    {data.entries.items.map((e) => (
                      <TR key={e.id}>
                        <TD>{formatDateTime(e.entryDate)}</TD>
                        <TD>
                          {ledgerTypeLabels[e.entryType]}
                          {e.narration && <div className="text-xs text-muted-foreground">{e.narration}</div>}
                        </TD>
                        <TD className="font-mono text-xs">
                          {e.referenceType === 'sales_invoice' ? (
                            <Link to={`/sales/invoices/${e.referenceId}`} className="text-primary hover:underline">
                              {e.referenceNo}
                            </Link>
                          ) : (
                            (e.referenceNo ?? '—')
                          )}
                        </TD>
                        <TD className="text-right tabular-nums">{e.debit > 0 ? formatMoney(e.debit) : ''}</TD>
                        <TD className="text-right tabular-nums">{e.credit > 0 ? formatMoney(e.credit) : ''}</TD>
                        <TD className="text-right tabular-nums">{balanceText(e.balanceAfter, formatMoney)}</TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
                <Pagination page={data.entries.page} pageSize={data.entries.pageSize} totalCount={data.entries.totalCount} onPageChange={setPage} onPageSizeChange={(size) => (setPageSize(size), setPage(1))} />
              </>
            )
          }
        </QueryState>
      </CardContent>
    </Card>
  )
}
