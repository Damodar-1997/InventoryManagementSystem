import { businessTypes, type CreateTenantRequest, type PagedResult, type PictureView, type PlanView, type TenantDetail, type TenantStatus, type TenantSummary, toQuery } from '@ims/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Search } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { EmptyState, PageHeader, Pagination, QueryState } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field, Input, Select } from '@/components/ui/form'
import { text } from '@/lib/formData'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { useCan } from '@/lib/access'
import { api, errorMessage } from '@/lib/api'
import { formatDate, formatDateTime } from '@/lib/format'
import { logoMaxSide, pictureTypes, shrinkPicture } from '@/lib/pictures'

const statusVariant = { pending: 'warning', active: 'success', suspended: 'danger', deactivated: 'neutral' } as const

export function TenantStatusBadge({ status }: { status: TenantStatus }) {
  return (
    <Badge variant={statusVariant[status] ?? 'neutral'} className="capitalize">
      {status}
    </Badge>
  )
}

export function TenantsPage() {
  const { has } = useCan()
  const [search, setSearch] = useState('')
  // The dashboard links here with ?status=pending and so on.
  const [searchParams] = useSearchParams()
  const [status, setStatus] = useState(() => searchParams.get('status') ?? '')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  // The dashboard's New business button opens the form at once (?new=1).
  const [creating, setCreating] = useState(() => searchParams.get('new') === '1')

  const params = { search: search.trim() || undefined, status: status || undefined, page, pageSize }
  const tenants = useQuery({
    queryKey: ['platform', 'tenants', 'list', params],
    queryFn: () => api.getJson<PagedResult<TenantSummary>>(`/api/v1/platform/tenants${toQuery(params)}`),
    placeholderData: (previous) => previous,
  })

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader
        title="Businesses"
        description="Every business on the platform. Approve registrations, manage status and switch features on or off."
        actions={
          has('platform.tenants.manage') && (
            <Button onClick={() => setCreating(true)}>
              <Plus aria-hidden /> New business
            </Button>
          )
        }
      />
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-60 flex-1">
          <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" aria-hidden />
          <Input
            aria-label="Search businesses"
            placeholder="Search by name or code"
            className="pl-9"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value)
              setPage(1)
            }}
          />
        </div>
        <Select
          aria-label="Status"
          className="w-44"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value)
            setPage(1)
          }}
        >
          <option value="">All statuses</option>
          <option value="pending">Waiting for approval</option>
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
          <option value="deactivated">Deactivated</option>
        </Select>
      </div>
      <QueryState query={tenants}>
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState>No businesses match.</EmptyState>
          ) : (
            <>
              <Table>
                <THead>
                  <tr>
                    <TH>Business</TH>
                    <TH>Code</TH>
                    <TH>Status</TH>
                    <TH>Plan</TH>
                    <TH className="text-right">Users</TH>
                    <TH>Created</TH>
                    <TH>Last sign-in</TH>
                  </tr>
                </THead>
                <TBody>
                  {data.items.map((tenant) => (
                    <TR key={tenant.id}>
                      <TD>
                        <Link to={`/platform/tenants/${tenant.id}`} className="font-medium text-primary hover:underline">
                          {tenant.displayName}
                        </Link>
                        {tenant.legalName !== tenant.displayName && <div className="text-xs text-muted-foreground">{tenant.legalName}</div>}
                      </TD>
                      <TD className="font-mono text-xs">{tenant.code}</TD>
                      <TD>
                        <TenantStatusBadge status={tenant.status} />
                      </TD>
                      <TD>{tenant.planCode ?? '—'}</TD>
                      <TD className="text-right tabular-nums">{tenant.userCount}</TD>
                      <TD className="whitespace-nowrap">{formatDate(tenant.createdAt)}</TD>
                      <TD className="whitespace-nowrap">{formatDateTime(tenant.lastLoginAt)}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
              <Pagination page={data.page} pageSize={data.pageSize} totalCount={data.totalCount} onPageChange={setPage} onPageSizeChange={(size) => (setPageSize(size), setPage(1))} />
            </>
          )
        }
      </QueryState>
      <CreateTenantDialog open={creating} onClose={() => setCreating(false)} />
    </div>
  )
}

function CreateTenantDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const plans = useQuery({ queryKey: ['platform', 'plans'], queryFn: () => api.getJson<PlanView[]>('/api/v1/platform/plans'), enabled: open })
  const [logo, setLogo] = useState<File | null>(null)
  // Only the kind is checked here: the logo is made small before it goes up, so a big photo still fits.
  const logoProblem = logo && !pictureTypes.split(',').includes(logo.type) ? 'Choose a JPEG, PNG or WebP picture.' : null
  const create = useMutation({
    // The logo goes up right after the business is created; if only the logo fails, it can be added on its page.
    mutationFn: async ({ body, logo }: { body: CreateTenantRequest; logo: File | null }) => {
      const tenant = await api.send<TenantDetail>('POST', '/api/v1/platform/tenants', body)
      if (logo) {
        const form = new FormData()
        form.append('file', await shrinkPicture(logo, logoMaxSide))
        await api.upload<PictureView>('PUT', `/api/v1/platform/tenants/${tenant.id}/logo`, form).catch(() => undefined)
      }
      return tenant
    },
    onSuccess: (tenant) => {
      setLogo(null)
      void queryClient.invalidateQueries({ queryKey: ['platform', 'tenants'] })
      onClose()
      navigate(`/platform/tenants/${tenant.id}`)
    },
  })

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    if (logoProblem) return
    const legalName = text(form, 'legalName') ?? ''
    create.mutate({ logo, body: {
      tenantCode: (text(form, 'tenantCode') ?? '').toUpperCase(),
      legalName,
      displayName: text(form, 'displayName') ?? legalName,
      planCode: text(form, 'planCode'),
      businessType: text(form, 'businessType') ?? 'general',
      admin: {
        fullName: text(form, 'fullName') ?? '',
        userName: text(form, 'userName') ?? '',
        email: text(form, 'email'),
        phone: text(form, 'phone'),
        password: String(form.get('password') ?? ''),
      },
    } })
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="New business"
      description="The business starts active. Its owner signs in with the temporary password and must change it."
      className="max-w-2xl"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="create-tenant" disabled={create.isPending}>
            {create.isPending ? 'Creating…' : 'Create business'}
          </Button>
        </>
      }
    >
      <form id="create-tenant" onSubmit={onSubmit} className="space-y-4">
        {create.error && <Alert variant="error">{errorMessage(create.error)}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Legal name">{(props) => <Input {...props} name="legalName" required />}</Field>
          <Field label="Business name" hint="Leave empty to use the legal name.">
            {(props) => <Input {...props} name="displayName" />}
          </Field>
          <Field label="Business code" hint="3–30 letters, digits or hyphens. Cannot be changed.">
            {(props) => <Input {...props} name="tenantCode" required minLength={3} maxLength={30} pattern="[A-Za-z][A-Za-z0-9\-]{2,29}" className="uppercase" />}
          </Field>
          <Field label="Business logo (optional)" hint="JPEG, PNG or WebP, up to 2 MB. It can also be added or changed later." error={logoProblem ?? undefined} className="sm:col-span-2">
            {(props) => <Input {...props} type="file" accept={pictureTypes} className="h-auto py-1.5" onChange={(event) => setLogo(event.target.files?.[0] ?? null)} />}
          </Field>
          <Field label="Plan" hint="Sets which features start switched on.">
            {(props) => (
              <Select {...props} name="planCode" defaultValue="">
                <option value="">Default plan</option>
                {plans.data?.map((plan) => (
                  <option key={plan.code} value={plan.code}>
                    {plan.name}
                    {plan.isDefault ? ' (default)' : ''}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Business type" hint="Changes some words on its screens and its starting units and categories. No data changes.">
            {(props) => (
              <Select {...props} name="businessType" defaultValue="general">
                {businessTypes.map((type) => (
                  <option key={type.code} value={type.code}>
                    {type.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        <fieldset className="grid gap-4 rounded-md border p-3 sm:grid-cols-2">
          <legend className="px-1 text-sm font-medium">Owner account</legend>
          <Field label="Full name">{(props) => <Input {...props} name="fullName" required />}</Field>
          <Field label="User name">{(props) => <Input {...props} name="userName" required autoComplete="off" />}</Field>
          <Field label="Email">{(props) => <Input {...props} name="email" type="email" />}</Field>
          <Field label="Mobile">{(props) => <Input {...props} name="phone" type="tel" />}</Field>
          <Field label="Temporary password" hint="At least 10 characters, with a lowercase letter and a digit." className="sm:col-span-2">
            {(props) => <Input {...props} name="password" required minLength={10} autoComplete="off" />}
          </Field>
        </fieldset>
      </form>
    </Dialog>
  )
}
