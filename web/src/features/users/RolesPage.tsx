import type { PermissionView, RoleView } from '@ims/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Copy, Pencil, Plus, Trash2 } from 'lucide-react'
import { type FormEvent, useMemo, useState } from 'react'
import { EmptyState, PageHeader, QueryState } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/form'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { useCan } from '@/lib/access'
import { api, errorMessage } from '@/lib/api'
import { usePermissions, useRoles } from './queries'

/** Departments in the order the Owner thinks of them, with plain names. Feature areas come from the server. */
const departments: { key: string; label: string; hint: string }[] = [
  { key: 'General', label: 'General', hint: 'Dashboard, users, business settings, branches and basic reports.' },
  { key: 'Catalog', label: 'Products', hint: 'Products, categories, units, prices, barcodes and labels.' },
  { key: 'Inventory', label: 'Inventory', hint: 'Stock in and out, counts, batches, expiry and transfers.' },
  { key: 'Sales', label: 'Sales', hint: 'Billing, invoices, payments, returns and customers.' },
  { key: 'Purchasing', label: 'Purchasing', hint: 'Suppliers, purchase orders, receipts and bills.' },
  { key: 'Tax', label: 'GST', hint: 'GST settings and GST reports.' },
  { key: 'Finance', label: 'Finance', hint: 'Cash and bank, receivables, payables, expenses and income.' },
  { key: 'Organisation', label: 'Branches', hint: 'More than one branch or warehouse.' },
  { key: 'Reports', label: 'Reports', hint: 'Advanced reports and exports.' },
  { key: 'System', label: 'System', hint: 'Notifications and the audit log.' },
  { key: 'Mobile', label: 'Mobile', hint: 'The phone app and billing without internet.' },
]

type Level = 'none' | 'view' | 'full' | 'custom'

function levelOf(items: PermissionView[], ticked: Set<string>): Level {
  const on = items.filter((p) => ticked.has(p.code))
  if (on.length === 0) return 'none'
  if (on.length === items.length) return 'full'
  const views = items.filter((p) => p.isView)
  if (views.length > 0 && on.length === views.length && on.every((p) => p.isView)) return 'view'
  return 'custom'
}

/**
 * The business's roles (User Management → Roles). Built-in roles can be copied; the business's own roles can be
 * changed and deleted. A role is made from departments: only the parts of the app the business has turned on.
 */
export function RolesPage() {
  const roles = useRoles()
  const permissions = usePermissions()
  const { has } = useCan()
  const canManage = has('users.manage')
  const [editing, setEditing] = useState<{ role: RoleView | null; copyOf?: RoleView } | null>(null)
  const [deleting, setDeleting] = useState<RoleView | null>(null)

  return (
    <div className="space-y-4">
      <PageHeader
        title="Roles"
        description="A role is a set of things a person may do. Give people roles on their page in User Management."
        actions={
          canManage && (
            <Button onClick={() => setEditing({ role: null })}>
              <Plus aria-hidden /> New role
            </Button>
          )
        }
      />
      <QueryState query={roles}>
        {(list) =>
          list.length === 0 ? (
            <EmptyState>No roles yet.</EmptyState>
          ) : (
            <Table>
              <THead>
                <TR>
                  <TH>Role</TH>
                  <TH>Type</TH>
                  <TH className="text-right">Users</TH>
                  <TH className="text-right">Permissions</TH>
                  {canManage && <TH className="text-right">Actions</TH>}
                </TR>
              </THead>
              <TBody>
                {list.map((role) => (
                  <TR key={role.code}>
                    <TD>
                      <p className="font-medium">{role.name}</p>
                      {role.description && <p className="text-xs text-muted-foreground">{role.description}</p>}
                    </TD>
                    <TD>{role.isSystem ? <Badge>Built-in</Badge> : <Badge variant="success">Your role</Badge>}</TD>
                    <TD className="text-right">{role.userCount ?? 0}</TD>
                    <TD className="text-right">{role.permissions.length}</TD>
                    {canManage && (
                      <TD className="text-right">
                        <div className="flex justify-end gap-1">
                          {!role.isSystem && (
                            <Button variant="ghost" size="sm" onClick={() => setEditing({ role })} aria-label={`Edit ${role.name}`}>
                              <Pencil aria-hidden /> Edit
                            </Button>
                          )}
                          <Button variant="ghost" size="sm" onClick={() => setEditing({ role: null, copyOf: role })} aria-label={`Copy ${role.name}`}>
                            <Copy aria-hidden /> Copy
                          </Button>
                          {!role.isSystem && (
                            <Button variant="ghost" size="sm" onClick={() => setDeleting(role)} aria-label={`Delete ${role.name}`}>
                              <Trash2 aria-hidden /> Delete
                            </Button>
                          )}
                        </div>
                      </TD>
                    )}
                  </TR>
                ))}
              </TBody>
            </Table>
          )
        }
      </QueryState>
      {editing && permissions.data && (
        <RoleEditor role={editing.role} copyOf={editing.copyOf} permissions={permissions.data} onClose={() => setEditing(null)} />
      )}
      {deleting && <DeleteRoleDialog role={deleting} onClose={() => setDeleting(null)} />}
    </div>
  )
}

/** Create (or copy) and edit a role: a name, what it is for, and per department No access / View only / Full access. */
function RoleEditor({ role, copyOf, permissions, onClose }: { role: RoleView | null; copyOf?: RoleView; permissions: PermissionView[]; onClose: () => void }) {
  const queryClient = useQueryClient()
  const source = role ?? copyOf
  const [ticked, setTicked] = useState(() => new Set(source?.permissions ?? []))
  const [open, setOpen] = useState<Set<string>>(() => new Set())
  const save = useMutation({
    mutationFn: (body: { name: string; description: string | null; permissions: string[] }) =>
      role ? api.send<RoleView>('PUT', `/api/v1/roles/${role.code}`, body) : api.send<RoleView>('POST', '/api/v1/roles', body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['roles'] })
      onClose()
    },
  })

  // Only the parts of the app the business has turned on. The server keeps what a role had in parts turned off.
  const groups = useMemo(() => {
    const usable = permissions.filter((p) => p.featureEnabled)
    return departments
      .map((d) => ({ ...d, items: usable.filter((p) => (p.department ?? 'General') === d.key) }))
      .filter((d) => d.items.length > 0)
  }, [permissions])

  const setLevel = (items: PermissionView[], level: Level) =>
    setTicked((current) => {
      const next = new Set(current)
      for (const p of items) next.delete(p.code)
      for (const p of items) if (level === 'full' || (level === 'view' && p.isView)) next.add(p.code)
      return next
    })

  const toggle = (code: string, on: boolean) =>
    setTicked((current) => {
      const next = new Set(current)
      if (on) next.add(code)
      else next.delete(code)
      return next
    })

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const shown = new Set(groups.flatMap((g) => g.items.map((p) => p.code)))
    save.mutate({
      name: String(form.get('name') ?? '').trim(),
      description: String(form.get('description') ?? '').trim() || null,
      permissions: [...ticked].filter((code) => shown.has(code)),
    })
  }

  const title = role ? `Edit ${role.name}` : copyOf ? `New role from ${copyOf.name}` : 'New role'
  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      description="Choose what people with this role may do in each department. Only the parts your business has turned on are shown."
      className="max-w-3xl"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="role-editor" disabled={save.isPending}>
            {save.isPending ? 'Saving…' : role ? 'Save role' : 'Create role'}
          </Button>
        </>
      }
    >
      <form id="role-editor" onSubmit={onSubmit} className="space-y-4">
        {save.error && <Alert variant="error">{errorMessage(save.error)}</Alert>}
        <Field label="Role name">
          {(props) => <Input {...props} name="name" required minLength={2} maxLength={100} defaultValue={role?.name ?? (copyOf ? `${copyOf.name} (copy)` : '')} autoFocus />}
        </Field>
        <Field label="What is it for? (optional)">
          {(props) => <Textarea {...props} name="description" maxLength={300} rows={2} defaultValue={role?.description ?? copyOf?.description ?? ''} />}
        </Field>
        <div className="space-y-2">
          <p className="text-sm font-medium">Departments</p>
          {groups.map((group) => {
            const level = levelOf(group.items, ticked)
            const hasViews = group.items.some((p) => p.isView)
            const expanded = open.has(group.key)
            return (
              <fieldset key={group.key} className="rounded-md border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <legend className="font-medium">{group.label}</legend>
                    <p className="text-xs text-muted-foreground">{group.hint}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Select
                      aria-label={`${group.label} access`}
                      value={level}
                      onChange={(event) => setLevel(group.items, event.target.value as Level)}
                      className="w-40"
                    >
                      <option value="none">No access</option>
                      {hasViews && <option value="view">View only</option>}
                      <option value="full">Full access</option>
                      {level === 'custom' && <option value="custom">Some things</option>}
                    </Select>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-expanded={expanded}
                      onClick={() =>
                        setOpen((current) => {
                          const next = new Set(current)
                          if (expanded) next.delete(group.key)
                          else next.add(group.key)
                          return next
                        })
                      }
                    >
                      {expanded ? 'Hide details' : 'Choose exactly'}
                    </Button>
                  </div>
                </div>
                {expanded && (
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    {group.items.map((p) => (
                      <Checkbox
                        key={p.code}
                        checked={ticked.has(p.code)}
                        onChange={(event) => toggle(p.code, event.target.checked)}
                        label={
                          <span>
                            {p.description ?? p.code}
                            <span className="block text-xs text-muted-foreground">{p.code}</span>
                          </span>
                        }
                      />
                    ))}
                  </div>
                )}
              </fieldset>
            )
          })}
        </div>
      </form>
    </Dialog>
  )
}

function DeleteRoleDialog({ role, onClose }: { role: RoleView; onClose: () => void }) {
  const queryClient = useQueryClient()
  const remove = useMutation({
    mutationFn: () => api.send('DELETE', `/api/v1/roles/${role.code}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['roles'] })
      onClose()
    },
  })
  const inUse = (role.userCount ?? 0) > 0
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Delete ${role.name}?`}
      description={inUse ? undefined : 'Nobody has this role. It is removed from the list; the audit log keeps its history.'}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => remove.mutate()} disabled={inUse || remove.isPending}>
            {remove.isPending ? 'Deleting…' : 'Delete role'}
          </Button>
        </>
      }
    >
      {inUse && <Alert variant="error">{role.userCount} user(s) have this role. Give them another role first.</Alert>}
      {remove.error && <Alert variant="error">{errorMessage(remove.error)}</Alert>}
    </Dialog>
  )
}
