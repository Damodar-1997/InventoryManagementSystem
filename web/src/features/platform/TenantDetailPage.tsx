import type { BusinessType, PagedResult, TenantDetail, TenantStatus, UpdateBusinessProfileRequest, UserSummary } from '@ims/shared'
import { businessTypeOf, businessTypes, toQuery } from '@ims/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Store } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { EmptyState, PageHeader, Pagination, QueryState } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { PictureField } from '@/components/pictures'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { Field, Select, Textarea } from '@/components/ui/form'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { Tabs } from '@/components/ui/tabs'
import { AuditLogView } from '@/features/audit/AuditLogView'
import { BusinessProfileForm } from '@/features/settings/BusinessProfileForm'
import { ResetPasswordDialog } from '@/features/users/UserDetailPage'
import { UserStatusBadges } from '@/features/users/UsersPage'
import { useCan } from '@/lib/access'
import { api, errorMessage } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { FeaturesPanel } from './FeaturesPanel'
import { TenantStatusBadge } from './TenantsPage'
import { UsagePanel } from './UsagePanel'

/** The status changes the server allows from each status (Domain TenantLifecycle). */
const transitions: Record<TenantStatus, { to: TenantStatus; label: string; danger?: boolean }[]> = {
  pending: [
    { to: 'active', label: 'Approve' },
    { to: 'deactivated', label: 'Reject', danger: true },
  ],
  active: [
    { to: 'suspended', label: 'Suspend', danger: true },
    { to: 'deactivated', label: 'Deactivate', danger: true },
  ],
  suspended: [
    { to: 'active', label: 'Reactivate' },
    { to: 'deactivated', label: 'Deactivate', danger: true },
  ],
  deactivated: [],
}

const consequences: Record<TenantStatus, string> = {
  active: 'Its users can sign in and work again.',
  suspended: 'Its users are blocked from signing in and using the app until you reactivate it. No data is removed.',
  deactivated: 'This is final: its users can never sign in again. Records are kept for the audit trail.',
  pending: '',
}

export function TenantDetailPage() {
  const { tenantId = '' } = useParams()
  const { has } = useCan()
  const queryClient = useQueryClient()
  const [tab, setTab] = useState('profile')
  const detailKey = ['platform', 'tenants', tenantId, 'detail']
  const tenant = useQuery({ queryKey: detailKey, queryFn: () => api.getJson<TenantDetail>(`/api/v1/platform/tenants/${tenantId}`) })
  const saveProfile = useMutation({
    mutationFn: (body: UpdateBusinessProfileRequest) => api.send<TenantDetail>('PUT', `/api/v1/platform/tenants/${tenantId}/profile`, body),
    onSuccess: (detail) => {
      queryClient.setQueryData(detailKey, detail)
      void queryClient.invalidateQueries({ queryKey: ['platform', 'tenants', 'list'] })
    },
  })
  const canManage = has('platform.tenants.manage')

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <Link to="/platform/tenants" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> All businesses
      </Link>
      <QueryState query={tenant}>
        {(data) => (
          <>
            <PageHeader
              title={data.profile.displayName}
              description={
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-mono">{data.code}</span>
                  <TenantStatusBadge status={data.status} />
                  <span>Plan: {data.planCode ?? '—'}</span>
                  <span>Created {formatDateTime(data.createdAt)}</span>
                </span>
              }
              actions={canManage && <StatusActions tenant={data} />}
            />
            {data.statusReason && data.status !== 'active' && <Alert>Reason: {data.statusReason}</Alert>}
            <Tabs
              label="Business details"
              value={tab}
              onValueChange={setTab}
              items={[
                {
                  value: 'profile',
                  label: 'Profile',
                  content: (
                    <Card>
                      <CardContent className="pt-5 space-y-5">
                        <PictureField
                          label="Business logo"
                          hint="Shown in the business's menu. JPEG, PNG or WebP, up to 2 MB."
                          path={`/api/v1/platform/tenants/${tenantId}/logo`}
                          pictureId={data.profile.logoId}
                          uploadPath={`/api/v1/platform/tenants/${tenantId}/logo`}
                          canEdit={canManage}
                          fallback={<Store className="size-8 text-muted-foreground" aria-hidden />}
                          onChanged={() => void queryClient.invalidateQueries({ queryKey: detailKey })}
                        />
                        <BusinessTypeField tenant={data} canEdit={canManage} />
                        <BusinessProfileForm
                          profile={data.profile}
                          readOnly={!canManage}
                          saving={saveProfile.isPending}
                          error={saveProfile.error}
                          saved={saveProfile.isSuccess}
                          onSave={(body) => saveProfile.mutate(body)}
                        />
                      </CardContent>
                    </Card>
                  ),
                },
                { value: 'usage', label: 'Usage', content: <UsagePanel tenantId={tenantId} /> },
                { value: 'features', label: 'Features', content: <FeaturesPanel tenantId={tenantId} /> },
                { value: 'users', label: 'Users', content: <TenantUsers tenantId={tenantId} /> },
                ...(has('platform.audit.view')
                  ? [{ value: 'audit', label: 'Audit', content: <AuditLogView endpoint={`/api/v1/platform/tenants/${tenantId}/audit-logs`} /> }]
                  : []),
              ]}
            />
          </>
        )}
      </QueryState>
    </div>
  )
}

/** The business type (ADR 0032): the words its screens use, and the units and categories it starts with. */
function BusinessTypeField({ tenant, canEdit }: { tenant: TenantDetail; canEdit: boolean }) {
  const queryClient = useQueryClient()
  const current = businessTypeOf(tenant.businessType)
  const change = useMutation({
    mutationFn: (businessType: BusinessType) => api.send<TenantDetail>('PUT', `/api/v1/platform/tenants/${tenant.id}/business-type`, { businessType }),
    onSuccess: (detail) => queryClient.setQueryData(['platform', 'tenants', tenant.id, 'detail'], detail),
  })
  return (
    <div className="space-y-2">
      <Field
        label="Business type"
        hint={`${businessTypes.find((t) => t.code === current)?.detail ?? ''}. Changes some words on its screens, and adds its starting units (and categories if it has none). No data is changed or removed.`}
      >
        {(props) => (
          <Select {...props} value={current} disabled={!canEdit || change.isPending} onChange={(event) => change.mutate(businessTypeOf(event.target.value))}>
            {businessTypes.map((type) => (
              <option key={type.code} value={type.code}>
                {type.name}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {change.error && <Alert variant="error">{errorMessage(change.error)}</Alert>}
      {change.isSuccess && <Alert variant="success">Business type saved. Its users see the new words at once.</Alert>}
    </div>
  )
}

function StatusActions({ tenant }: { tenant: TenantDetail }) {
  const queryClient = useQueryClient()
  const [target, setTarget] = useState<{ to: TenantStatus; label: string } | null>(null)
  const [reason, setReason] = useState('')
  const change = useMutation({
    mutationFn: (body: { status: TenantStatus; reason: string | null }) => api.send<TenantDetail>('POST', `/api/v1/platform/tenants/${tenant.id}/status`, body),
    onSuccess: (detail) => {
      queryClient.setQueryData(['platform', 'tenants', tenant.id, 'detail'], detail)
      void queryClient.invalidateQueries({ queryKey: ['platform', 'tenants', 'list'] })
      void queryClient.invalidateQueries({ queryKey: ['platform', 'dashboard'] })
      setTarget(null)
      setReason('')
    },
  })
  const close = () => {
    change.reset()
    setTarget(null)
  }

  return (
    <>
      {transitions[tenant.status].map((t) => (
        <Button key={t.to} variant={t.danger ? 'outline' : 'default'} onClick={() => setTarget(t)}>
          {t.label}
        </Button>
      ))}
      <Dialog
        open={target !== null}
        onClose={close}
        title={`${target?.label ?? ''} ${tenant.profile.displayName}?`}
        description={target ? consequences[target.to] : undefined}
        footer={
          <>
            <Button variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button
              variant={target?.to === 'active' ? 'default' : 'danger'}
              disabled={change.isPending}
              onClick={() => target && change.mutate({ status: target.to, reason: reason.trim() || null })}
            >
              {target?.label}
            </Button>
          </>
        }
      >
        {change.error && <Alert variant="error">{errorMessage(change.error)}</Alert>}
        <Field label="Reason" hint="Recorded in the audit log and shown on this page.">
          {(props) => <Textarea {...props} value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} />}
        </Field>
      </Dialog>
    </>
  )
}

function TenantUsers({ tenantId }: { tenantId: string }) {
  const { has } = useCan()
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [resetting, setResetting] = useState<UserSummary | null>(null)
  const params = { page, pageSize }
  const users = useQuery({
    queryKey: ['platform', 'tenants', tenantId, 'users', params],
    queryFn: () => api.getJson<PagedResult<UserSummary>>(`/api/v1/platform/tenants/${tenantId}/users${toQuery(params)}`),
    placeholderData: (previous) => previous,
  })
  const canReset = has('platform.users.reset_password')

  return (
    <QueryState query={users}>
      {(data) =>
        data.items.length === 0 ? (
          <EmptyState>This business has no users.</EmptyState>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Read-only list. The business manages its own users; you can only reset a password, for example when the owner is locked out.
            </p>
            <Table>
              <THead>
                <tr>
                  <TH>Name</TH>
                  <TH>User name</TH>
                  <TH>Roles</TH>
                  <TH>Status</TH>
                  <TH>Last sign-in</TH>
                  {canReset && <TH className="sr-only">Actions</TH>}
                </tr>
              </THead>
              <TBody>
                {data.items.map((user) => (
                  <TR key={user.id}>
                    <TD className="font-medium">{user.fullName}</TD>
                    <TD className="font-mono text-xs">{user.userName}</TD>
                    <TD>{user.roles.join(', ') || '—'}</TD>
                    <TD>
                      <UserStatusBadges user={user} />
                    </TD>
                    <TD className="whitespace-nowrap">{formatDateTime(user.lastLoginAt)}</TD>
                    {canReset && (
                      <TD className="text-right">
                        <Button variant="outline" size="sm" onClick={() => setResetting(user)}>
                          Reset password
                        </Button>
                      </TD>
                    )}
                  </TR>
                ))}
              </TBody>
            </Table>
            <Pagination page={data.page} pageSize={data.pageSize} totalCount={data.totalCount} onPageChange={setPage} onPageSizeChange={(size) => (setPageSize(size), setPage(1))} />
            <ResetPasswordDialog
              open={resetting !== null}
              onClose={() => setResetting(null)}
              path={`/api/v1/platform/tenants/${tenantId}/users/${resetting?.id ?? ''}/reset-password`}
              name={resetting?.fullName ?? ''}
            />
          </div>
        )
      }
    </QueryState>
  )
}
