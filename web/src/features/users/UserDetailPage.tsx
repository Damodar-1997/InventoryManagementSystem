import type { LoginHistoryItem, PagedResult, PermissionOverride, PermissionView, SessionInfo, UpdateUserRequest, UserDetail } from '@ims/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { Link, useParams } from 'react-router'
import { EmptyState, PageHeader, Pagination, QueryState } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { PictureField } from '@/components/pictures'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { Checkbox, Field, Input, Select } from '@/components/ui/form'
import { text } from '@/lib/formData'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { Tabs } from '@/components/ui/tabs'
import { useCan } from '@/lib/access'
import { initialsOf } from '@/lib/pictures'
import { meContextKey } from '@/lib/queryClient'
import { api, errorMessage } from '@/lib/api'
import { formatDateTime, humanize } from '@/lib/format'
import { usePermissions, useRoles } from './queries'
import { RoleLabel, UserStatusBadges } from './UsersPage'

/** Shared mutation: PUT/POST something about the user and put the answer in the cache. */
function useUserUpdate<TBody>(userId: string, method: 'PUT' | 'POST', path: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: TBody) => api.send<UserDetail>(method, `/api/v1/users/${userId}${path}`, body),
    onSuccess: (user) => {
      queryClient.setQueryData(['users', 'detail', userId], user)
      void queryClient.invalidateQueries({ queryKey: ['users', 'list'] })
    },
  })
}

export function UserDetailPage() {
  const { userId = '' } = useParams()
  const { has, context } = useCan()
  const [tab, setTab] = useState('profile')
  const user = useQuery({ queryKey: ['users', 'detail', userId], queryFn: () => api.getJson<UserDetail>(`/api/v1/users/${userId}`) })
  const canManage = has('users.manage')
  const isSelf = context?.user.id === userId
  const queryClient = useQueryClient()

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <Link to="/users" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> All users
      </Link>
      <QueryState query={user}>
        {(data) => (
          <>
            <PageHeader
              title={data.fullName}
              description={
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-mono">{data.userName}</span>
                  <UserStatusBadges user={data} />
                </span>
              }
              actions={canManage && !isSelf && <UserActions user={data} />}
            />
            <Card>
              <CardContent className="pt-5">
                <PictureField
                  label="Profile picture"
                  hint="Shown in the menu and the user list. JPEG, PNG or WebP, up to 2 MB."
                  path={`/api/v1/users/${data.id}/photo`}
                  pictureId={data.photoId}
                  uploadPath={`/api/v1/users/${data.id}/photo`}
                  canEdit={canManage}
                  round
                  fallback={<span className="text-xl font-semibold text-muted-foreground">{initialsOf(data.fullName) || '?'}</span>}
                  onChanged={() => {
                    void queryClient.invalidateQueries({ queryKey: ['users'] })
                    if (isSelf) void queryClient.invalidateQueries({ queryKey: meContextKey })
                  }}
                />
              </CardContent>
            </Card>
            {isSelf && canManage && (
              <Alert>This is your own account. Another administrator must change your roles, permissions or status. Manage your password under My account.</Alert>
            )}
            <Tabs
              label="User details"
              value={tab}
              onValueChange={setTab}
              items={[
                { value: 'profile', label: 'Profile', content: <ProfileTab user={data} readOnly={!canManage} /> },
                { value: 'access', label: 'Roles & permissions', content: <AccessTab user={data} readOnly={!canManage || isSelf} /> },
                ...((context?.branches.length ?? 0) > 1
                  ? [{ value: 'branches', label: 'Branches', content: <BranchesTab user={data} readOnly={!canManage || isSelf} /> }]
                  : []),
                ...(canManage ? [{ value: 'sessions', label: 'Sessions', content: <SessionsTab userId={data.id} readOnly={isSelf} /> }] : []),
                { value: 'history', label: 'Sign-in history', content: <LoginHistoryTab userId={data.id} /> },
              ]}
            />
          </>
        )}
      </QueryState>
    </div>
  )
}

function UserActions({ user }: { user: UserDetail }) {
  const queryClient = useQueryClient()
  const [resetting, setResetting] = useState(false)
  const toggle = useUserUpdate<undefined>(user.id, 'POST', user.isActive ? '/deactivate' : '/activate')
  const unlock = useMutation({
    mutationFn: () => api.send('POST', `/api/v1/users/${user.id}/unlock`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['users'] }),
  })
  const error = toggle.error ?? unlock.error

  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex flex-wrap gap-2">
        {user.isLockedOut && (
          <Button variant="outline" onClick={() => unlock.mutate()} disabled={unlock.isPending}>
            Unlock
          </Button>
        )}
        <Button variant="outline" onClick={() => setResetting(true)}>
          Reset password
        </Button>
        <Button variant={user.isActive ? 'danger' : 'default'} onClick={() => toggle.mutate(undefined)} disabled={toggle.isPending}>
          {user.isActive ? 'Deactivate' : 'Activate'}
        </Button>
      </div>
      {error && <Alert variant="error">{errorMessage(error)}</Alert>}
      <ResetPasswordDialog open={resetting} onClose={() => setResetting(false)} path={`/api/v1/users/${user.id}/reset-password`} name={user.fullName} />
    </div>
  )
}

/** Sets a temporary password; the user must change it at next sign-in and their sessions end. */
export function ResetPasswordDialog({ open, onClose, path, name }: { open: boolean; onClose: () => void; path: string; name: string }) {
  const queryClient = useQueryClient()
  const reset = useMutation({
    mutationFn: (temporaryPassword: string) => api.send('POST', path, { temporaryPassword }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['users'] })
      void queryClient.invalidateQueries({ queryKey: ['platform', 'tenants'] })
    },
  })
  const close = () => {
    reset.reset()
    onClose()
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      title={`Reset password for ${name}`}
      description="Give them the temporary password in person or by phone. They must choose a new one at next sign-in, and their open sessions end."
      footer={
        reset.isSuccess ? (
          <Button onClick={close}>Done</Button>
        ) : (
          <>
            <Button variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" form="reset-password" disabled={reset.isPending}>
              Reset password
            </Button>
          </>
        )
      }
    >
      {reset.isSuccess ? (
        <Alert variant="success">The password was reset.</Alert>
      ) : (
        <form
          id="reset-password"
          onSubmit={(event) => {
            event.preventDefault()
            reset.mutate(String(new FormData(event.currentTarget).get('temporaryPassword') ?? ''))
          }}
          className="space-y-4"
        >
          {reset.error && <Alert variant="error">{errorMessage(reset.error)}</Alert>}
          <Field label="Temporary password" hint="At least 10 characters, with a lowercase letter and a digit.">
            {(props) => <Input {...props} name="temporaryPassword" required minLength={10} autoComplete="off" />}
          </Field>
        </form>
      )}
    </Dialog>
  )
}

function ProfileTab({ user, readOnly }: { user: UserDetail; readOnly: boolean }) {
  const { context } = useCan()
  const save = useUserUpdate<UpdateUserRequest>(user.id, 'PUT', '')
  const branches = context?.branches ?? []

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    save.mutate({
      fullName: text(form, 'fullName') ?? '',
      email: text(form, 'email'),
      phone: text(form, 'phone'),
      defaultBranchId: text(form, 'defaultBranchId'),
    })
  }

  return (
    <Card>
      <CardContent className="pt-5">
        <form onSubmit={onSubmit} className="grid max-w-xl gap-4">
          {save.error && <Alert variant="error">{errorMessage(save.error)}</Alert>}
          {save.isSuccess && <Alert variant="success">Saved.</Alert>}
          <fieldset disabled={readOnly} className="grid gap-4">
            <Field label="Full name">{(props) => <Input {...props} name="fullName" defaultValue={user.fullName} required />}</Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Email">{(props) => <Input {...props} name="email" type="email" defaultValue={user.email ?? ''} />}</Field>
              <Field label="Mobile">{(props) => <Input {...props} name="phone" type="tel" defaultValue={user.phone ?? ''} />}</Field>
            </div>
            {branches.length > 0 && (
              <Field label="Default branch">
                {(props) => (
                  <Select {...props} name="defaultBranchId" defaultValue={user.defaultBranchId ?? ''}>
                    <option value="">Business default</option>
                    {branches.map((branch) => (
                      <option key={branch.id} value={branch.id}>
                        {branch.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            )}
          </fieldset>
          <dl className="grid gap-1 text-sm text-muted-foreground sm:grid-cols-2">
            <div>
              <dt className="inline">Created: </dt>
              <dd className="inline">{formatDateTime(user.createdAt)}</dd>
            </div>
            <div>
              <dt className="inline">Last sign-in: </dt>
              <dd className="inline">{formatDateTime(user.lastLoginAt)}</dd>
            </div>
          </dl>
          {!readOnly && (
            <div>
              <Button type="submit" disabled={save.isPending}>
                {save.isPending ? 'Saving…' : 'Save'}
              </Button>
            </div>
          )}
        </form>
      </CardContent>
    </Card>
  )
}

type OverrideChoice = '' | 'grant' | 'deny'

function AccessTab({ user, readOnly }: { user: UserDetail; readOnly: boolean }) {
  const roles = useRoles()
  const permissions = usePermissions()
  const saveRoles = useUserUpdate<{ roles: string[] }>(user.id, 'PUT', '/roles')
  const saveOverrides = useUserUpdate<{ overrides: PermissionOverride[] }>(user.id, 'PUT', '/permissions')
  const [selectedRoles, setSelectedRoles] = useState(() => new Set(user.roles))
  const [overrides, setOverrides] = useState<Record<string, OverrideChoice>>(() =>
    Object.fromEntries(user.overrides.map((o) => [o.code, o.isGranted ? 'grant' : 'deny'])),
  )
  const effective = new Set(user.effectivePermissions)

  // Features the business has turned off are hidden: their permissions do nothing. Exceptions already set for them stay
  // in overrides, so saving keeps them and they work again when the feature is turned on.
  const groups = new Map<string, PermissionView[]>()
  for (const permission of permissions.data ?? []) {
    if (!permission.featureEnabled) continue
    const key = permission.featureCode ?? 'GENERAL'
    groups.set(key, [...(groups.get(key) ?? []), permission])
  }

  const toggleRole = (code: string, on: boolean) =>
    setSelectedRoles((current) => {
      const next = new Set(current)
      if (on) next.add(code)
      else next.delete(code)
      return next
    })

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Roles</CardTitle>
          <CardDescription>A role is a set of permissions. Most users need only one.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {saveRoles.error && <Alert variant="error">{errorMessage(saveRoles.error)}</Alert>}
          {saveRoles.isSuccess && <Alert variant="success">Roles saved.</Alert>}
          <fieldset disabled={readOnly} className="grid gap-2 sm:grid-cols-2">
            <legend className="sr-only">Roles</legend>
            {roles.data?.map((role) => (
              <Checkbox
                key={role.code}
                checked={selectedRoles.has(role.code)}
                onChange={(event) => toggleRole(role.code, event.target.checked)}
                label={<RoleLabel role={role} />}
              />
            ))}
          </fieldset>
          {!readOnly && (
            <Button onClick={() => saveRoles.mutate({ roles: [...selectedRoles] })} disabled={saveRoles.isPending}>
              Save roles
            </Button>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Permission exceptions</CardTitle>
          <CardDescription>
            Allow or deny single permissions for this user on top of their roles. A deny always wins. Features your business has turned off are
            not shown; any exceptions already set for them are kept.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {saveOverrides.error && <Alert variant="error">{errorMessage(saveOverrides.error)}</Alert>}
          {saveOverrides.isSuccess && <Alert variant="success">Permission exceptions saved.</Alert>}
          <QueryState query={permissions}>
            {() => (
              <div className="space-y-2">
                {[...groups.entries()].map(([feature, items]) => (
                  <details key={feature} className="rounded-md border" open={items.some((p) => overrides[p.code])}>
                    <summary className="cursor-pointer px-3 py-2 text-sm font-medium">
                      {feature === 'GENERAL' ? 'General' : humanize(feature)}
                    </summary>
                    <ul className="divide-y border-t">
                      {items.map((permission) => (
                        <li key={permission.code} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                          <div className="min-w-0 flex-1">
                            <div>{permission.description ?? humanize(permission.code)}</div>
                            <div className="font-mono text-xs text-muted-foreground">{permission.code}</div>
                          </div>
                          {effective.has(permission.code) ? <Badge variant="success">Has it</Badge> : <Badge>No</Badge>}
                          <Select
                            aria-label={`Exception for ${permission.code}`}
                            className="w-36"
                            disabled={readOnly}
                            value={overrides[permission.code] ?? ''}
                            onChange={(event) => setOverrides((current) => ({ ...current, [permission.code]: event.target.value as OverrideChoice }))}
                          >
                            <option value="">From roles</option>
                            <option value="grant">Allow</option>
                            <option value="deny">Deny</option>
                          </Select>
                        </li>
                      ))}
                    </ul>
                  </details>
                ))}
              </div>
            )}
          </QueryState>
          {!readOnly && (
            <Button
              onClick={() =>
                saveOverrides.mutate({
                  overrides: Object.entries(overrides)
                    .filter(([, choice]) => choice !== '')
                    .map(([code, choice]) => ({ code, isGranted: choice === 'grant' })),
                })
              }
              disabled={saveOverrides.isPending}
            >
              Save exceptions
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

function BranchesTab({ user, readOnly }: { user: UserDetail; readOnly: boolean }) {
  const { context } = useCan()
  const save = useUserUpdate<{ branchIds: string[] }>(user.id, 'PUT', '/branches')

  return (
    <Card>
      <CardHeader>
        <CardTitle>Branches</CardTitle>
        <CardDescription>The branches this user works in.</CardDescription>
      </CardHeader>
      {user.effectivePermissions.includes('inventory.all_branches') && (
        <p className="px-6 pb-3 text-sm text-muted-foreground">
          This user can see and sell the stock of every branch (permission inventory.all_branches). The ticks below count only if you set that
          permission to Deny on the Permissions tab.
        </p>
      )}
      <CardContent>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault()
            save.mutate({ branchIds: new FormData(event.currentTarget).getAll('branchIds').map(String) })
          }}
        >
          {save.error && <Alert variant="error">{errorMessage(save.error)}</Alert>}
          {save.isSuccess && <Alert variant="success">Branches saved.</Alert>}
          <fieldset disabled={readOnly} className="space-y-2">
            <legend className="sr-only">Branches</legend>
            {context?.branches.map((branch) => (
              <Checkbox key={branch.id} name="branchIds" value={branch.id} defaultChecked={user.branchIds.includes(branch.id)} label={branch.name} />
            ))}
          </fieldset>
          {!readOnly && (
            <Button type="submit" disabled={save.isPending}>
              Save branches
            </Button>
          )}
        </form>
      </CardContent>
    </Card>
  )
}

export function SessionTable({ sessions, onRevoke }: { sessions: SessionInfo[]; onRevoke?: (session: SessionInfo) => void }) {
  if (sessions.length === 0) return <EmptyState>No open sessions.</EmptyState>
  return (
    <Table>
      <THead>
        <tr>
          <TH>Device</TH>
          <TH>Started</TH>
          <TH>Last used</TH>
          <TH>Expires</TH>
          {onRevoke && <TH className="sr-only">Actions</TH>}
        </tr>
      </THead>
      <TBody>
        {sessions.map((session) => (
          <TR key={session.sessionId}>
            <TD>
              <div className="flex items-center gap-2">
                <span className="capitalize">{session.clientType}</span>
                {session.isCurrent && <Badge variant="info">This device</Badge>}
              </div>
              <div className="max-w-xs truncate text-xs text-muted-foreground" title={session.userAgent ?? undefined}>
                {session.ipAddress ?? 'Unknown address'} · {session.userAgent ?? 'Unknown browser'}
              </div>
            </TD>
            <TD className="whitespace-nowrap">{formatDateTime(session.startedAt)}</TD>
            <TD className="whitespace-nowrap">{formatDateTime(session.lastUsedAt)}</TD>
            <TD className="whitespace-nowrap">{formatDateTime(session.expiresAt)}</TD>
            {onRevoke && (
              <TD className="text-right">
                {!session.isCurrent && (
                  <Button variant="outline" size="sm" onClick={() => onRevoke(session)}>
                    Sign out
                  </Button>
                )}
              </TD>
            )}
          </TR>
        ))}
      </TBody>
    </Table>
  )
}

function SessionsTab({ userId, readOnly }: { userId: string; readOnly: boolean }) {
  const queryClient = useQueryClient()
  const sessions = useQuery({ queryKey: ['users', 'sessions', userId], queryFn: () => api.getJson<SessionInfo[]>(`/api/v1/users/${userId}/sessions`) })
  const revokeAll = useMutation({
    mutationFn: () => api.send('DELETE', `/api/v1/users/${userId}/sessions`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['users', 'sessions', userId] }),
  })

  return (
    <div className="space-y-3">
      {revokeAll.error && <Alert variant="error">{errorMessage(revokeAll.error)}</Alert>}
      {!readOnly && (
        <Button variant="danger" onClick={() => revokeAll.mutate()} disabled={revokeAll.isPending || sessions.data?.length === 0}>
          Sign out everywhere
        </Button>
      )}
      <QueryState query={sessions}>{(data) => <SessionTable sessions={data} />}</QueryState>
    </div>
  )
}

function LoginHistoryTab({ userId }: { userId: string }) {
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const history = useQuery({
    queryKey: ['users', 'login-history', userId, page, pageSize],
    queryFn: () => api.getJson<PagedResult<LoginHistoryItem>>(`/api/v1/users/${userId}/login-history?page=${page}&pageSize=${pageSize}`),
    placeholderData: (previous) => previous,
  })

  return (
    <QueryState query={history}>
      {(data) =>
        data.items.length === 0 ? (
          <EmptyState>No sign-in attempts yet.</EmptyState>
        ) : (
          <div className="space-y-3">
            <Table>
              <THead>
                <tr>
                  <TH>When</TH>
                  <TH>Result</TH>
                  <TH>Client</TH>
                  <TH>Address</TH>
                </tr>
              </THead>
              <TBody>
                {data.items.map((item, index) => (
                  <TR key={`${item.occurredAt}-${index}`}>
                    <TD className="whitespace-nowrap">{formatDateTime(item.occurredAt)}</TD>
                    <TD>{item.succeeded ? <Badge variant="success">Signed in</Badge> : <Badge variant="danger">{humanize(item.failureReason ?? 'failed')}</Badge>}</TD>
                    <TD className="capitalize">{item.clientType ?? '—'}</TD>
                    <TD>
                      {item.ipAddress ?? '—'}
                      {item.userAgent && <div className="max-w-xs truncate text-xs text-muted-foreground">{item.userAgent}</div>}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <Pagination page={data.page} pageSize={data.pageSize} totalCount={data.totalCount} onPageChange={setPage} onPageSizeChange={(size) => (setPageSize(size), setPage(1))} />
          </div>
        )
      }
    </QueryState>
  )
}
