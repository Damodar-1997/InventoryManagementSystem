import { type CreateUserRequest, type PagedResult, type RoleView, toQuery, type UserDetail, type UserSummary } from '@ims/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Search } from 'lucide-react'
import { Avatar } from '@/components/pictures'
import { type FormEvent, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { EmptyState, PageHeader, Pagination, QueryState } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Checkbox, Field, Input, Select } from '@/components/ui/form'
import { text } from '@/lib/formData'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { useCan } from '@/lib/access'
import { api, errorMessage } from '@/lib/api'
import { useRoles } from './queries'
import { formatDateTime } from '@/lib/format'

export function UserStatusBadges({ user }: { user: Pick<UserSummary, 'isActive' | 'isLockedOut' | 'mustChangePassword'> }) {
  return (
    <span className="flex flex-wrap gap-1">
      {user.isActive ? <Badge variant="success">Active</Badge> : <Badge>Inactive</Badge>}
      {user.isLockedOut && <Badge variant="danger">Locked</Badge>}
      {user.mustChangePassword && <Badge variant="warning">Temporary password</Badge>}
    </span>
  )
}

export function UsersPage() {
  const { has } = useCan()
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [creating, setCreating] = useState(false)

  const params = { search: search.trim() || undefined, isActive: status === '' ? undefined : status === 'active', page, pageSize }
  const users = useQuery({
    queryKey: ['users', 'list', params],
    queryFn: () => api.getJson<PagedResult<UserSummary>>(`/api/v1/users${toQuery(params)}`),
    placeholderData: (previous) => previous,
  })

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader
        title="User Management"
        description={
          <>
            People who can sign in to your business, their roles and what they may do.{' '}
            <Link to="/roles" className="text-primary underline">
              Make your own roles
            </Link>
          </>
        }
        actions={
          has('users.manage') && (
            <Button onClick={() => setCreating(true)}>
              <Plus aria-hidden /> Add user
            </Button>
          )
        }
      />
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-60 flex-1">
          <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" aria-hidden />
          <Input
            aria-label="Search users"
            placeholder="Search by name, user name or email"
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
          className="w-40"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value)
            setPage(1)
          }}
        >
          <option value="">All users</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </Select>
      </div>
      <QueryState query={users}>
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState>No users match.</EmptyState>
          ) : (
            <>
              <Table>
                <THead>
                  <tr>
                    <TH>Name</TH>
                    <TH>User name</TH>
                    <TH>Roles</TH>
                    <TH>Status</TH>
                    <TH>Last sign-in</TH>
                  </tr>
                </THead>
                <TBody>
                  {data.items.map((user) => (
                    <TR key={user.id}>
                      <TD>
                        <div className="flex items-center gap-2.5">
                          <Avatar path={`/api/v1/users/${user.id}/photo`} pictureId={user.photoId} name={user.fullName} className="size-8" />
                          <div className="min-w-0">
                            <Link to={`/users/${user.id}`} className="font-medium text-primary hover:underline">
                              {user.fullName}
                            </Link>
                            {user.email && <div className="text-xs text-muted-foreground">{user.email}</div>}
                          </div>
                        </div>
                      </TD>
                      <TD className="font-mono text-xs">{user.userName}</TD>
                      <TD>{user.roles.join(', ') || '—'}</TD>
                      <TD>
                        <UserStatusBadges user={user} />
                      </TD>
                      <TD className="whitespace-nowrap">{formatDateTime(user.lastLoginAt)}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
              <Pagination page={data.page} pageSize={data.pageSize} totalCount={data.totalCount} onPageChange={setPage} onPageSizeChange={(size) => (setPageSize(size), setPage(1))} />
            </>
          )
        }
      </QueryState>
      <CreateUserDialog open={creating} onClose={() => setCreating(false)} />
    </div>
  )
}

function CreateUserDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { context } = useCan()
  const roles = useRoles()
  const create = useMutation({
    mutationFn: (body: CreateUserRequest) => api.send<UserDetail>('POST', '/api/v1/users', body),
    onSuccess: (user) => {
      void queryClient.invalidateQueries({ queryKey: ['users'] })
      onClose()
      navigate(`/users/${user.id}`)
    },
  })
  const branches = context?.branches ?? []

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    create.mutate({
      fullName: text(form, 'fullName') ?? '',
      userName: text(form, 'userName') ?? '',
      email: text(form, 'email'),
      phone: text(form, 'phone'),
      temporaryPassword: String(form.get('temporaryPassword') ?? ''),
      roles: form.getAll('roles').map(String),
      branchIds: branches.length > 1 ? form.getAll('branchIds').map(String) : undefined,
    })
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Add user"
      description="They sign in with the temporary password and must choose their own."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="create-user" disabled={create.isPending}>
            {create.isPending ? 'Adding…' : 'Add user'}
          </Button>
        </>
      }
    >
      <form id="create-user" onSubmit={onSubmit} className="space-y-4">
        {create.error && <Alert variant="error">{errorMessage(create.error)}</Alert>}
        <Field label="Full name">{(props) => <Input {...props} name="fullName" required />}</Field>
        <Field label="User name" hint="Letters, digits and - . _ @ +">
          {(props) => <Input {...props} name="userName" required autoComplete="off" />}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Email">{(props) => <Input {...props} name="email" type="email" />}</Field>
          <Field label="Mobile">{(props) => <Input {...props} name="phone" type="tel" />}</Field>
        </div>
        <Field label="Temporary password" hint="At least 10 characters, with a lowercase letter and a digit.">
          {(props) => <Input {...props} name="temporaryPassword" type="text" required minLength={10} autoComplete="off" />}
        </Field>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Roles</legend>
          {roles.isPending && <p className="text-sm text-muted-foreground">Loading roles…</p>}
          {roles.data?.map((role) => (
            <Checkbox key={role.code} name="roles" value={role.code} label={<RoleLabel role={role} />} />
          ))}
        </fieldset>
        {branches.length > 1 && (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Branches</legend>
            {branches.map((branch) => (
              <Checkbox key={branch.id} name="branchIds" value={branch.id} defaultChecked={branch.isDefault} label={branch.name} />
            ))}
          </fieldset>
        )}
      </form>
    </Dialog>
  )
}

export function RoleLabel({ role }: { role: RoleView }) {
  return (
    <>
      <span className="font-medium">{role.name}</span>
      {role.description && <span className="block text-xs text-muted-foreground">{role.description}</span>}
    </>
  )
}
