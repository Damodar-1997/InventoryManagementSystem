import type { PermissionView, RoleView } from '@ims/shared'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { json, meContext, mockApi, renderApp, signIn } from '@/test/renderApp'

const roles: RoleView[] = [
  { code: 'STAFF', name: 'Staff', description: 'Basic billing and product lookup.', isSystem: true, permissions: ['products.view'], userCount: 3 },
  { code: 'CUSTOM_AAA', name: 'Packer', description: 'Packs orders', isSystem: false, permissions: ['products.view'], userCount: 1 },
  { code: 'CUSTOM_BBB', name: 'Unused', description: null, isSystem: false, permissions: ['products.view'], userCount: 0 },
]

const permissions: PermissionView[] = [
  { code: 'products.view', featureCode: 'PRODUCTS', description: 'See products.', featureEnabled: true, department: 'Catalog', isView: true },
  { code: 'products.manage', featureCode: 'PRODUCTS', description: 'Create and change products.', featureEnabled: true, department: 'Catalog', isView: false },
  { code: 'sales.view', featureCode: 'SALES', description: 'See invoices.', featureEnabled: true, department: 'Sales', isView: true },
  { code: 'sales.invoice.create', featureCode: 'SALES', description: 'Create invoices.', featureEnabled: true, department: 'Sales', isView: false },
  // Turned off for this business: not shown.
  { code: 'finance.view', featureCode: 'FINANCE', description: 'See finance.', featureEnabled: false, department: 'Finance', isView: true },
]

const owner = () => json(meContext({ permissions: ['users.view', 'users.manage'] }))

describe('Roles page', () => {
  beforeEach(() => signIn())

  it('lists built-in and own roles; built-in roles can only be copied', async () => {
    mockApi({ 'GET /api/v1/me/context': owner, 'GET /api/v1/roles': () => json(roles), 'GET /api/v1/permissions': () => json(permissions) })
    renderApp('/roles')
    const staff = (await screen.findByText('Staff')).closest('tr')!
    expect(within(staff).getByText('Built-in')).toBeInTheDocument()
    expect(within(staff).queryByRole('button', { name: 'Edit Staff' })).not.toBeInTheDocument()
    expect(within(staff).getByRole('button', { name: 'Copy Staff' })).toBeInTheDocument()
    const packer = screen.getByText('Packer').closest('tr')!
    expect(within(packer).getByText('Your role')).toBeInTheDocument()
    expect(within(packer).getByRole('button', { name: 'Edit Packer' })).toBeInTheDocument()
  })

  it('makes a role from departments: only parts that are on, with View only and Full access', async () => {
    const fetch = mockApi({
      'GET /api/v1/me/context': owner,
      'GET /api/v1/roles': () => json(roles),
      'GET /api/v1/permissions': () => json(permissions),
      'POST /api/v1/roles': () => json({ ...roles[1], code: 'CUSTOM_NEW', name: 'Counter' }, 201),
    })
    renderApp('/roles')
    await userEvent.click(await screen.findByRole('button', { name: 'New role' }))
    const dialog = await screen.findByRole('dialog', { name: 'New role' })
    expect(within(dialog).queryByText('Finance')).not.toBeInTheDocument()

    await userEvent.type(within(dialog).getByLabelText('Role name'), 'Counter')
    await userEvent.selectOptions(within(dialog).getByLabelText('Products access'), 'view')
    await userEvent.selectOptions(within(dialog).getByLabelText('Sales access'), 'full')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create role' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    const post = fetch.mock.calls.find(([url, init]) => String(url).endsWith('/api/v1/roles') && init?.method === 'POST')!
    const body = JSON.parse(String(post[1]!.body)) as { name: string; permissions: string[] }
    expect(body.name).toBe('Counter')
    expect([...body.permissions].sort()).toEqual(['products.view', 'sales.invoice.create', 'sales.view'])
  })

  it('copies a built-in role and lets single permissions be ticked', async () => {
    const fetch = mockApi({
      'GET /api/v1/me/context': owner,
      'GET /api/v1/roles': () => json(roles),
      'GET /api/v1/permissions': () => json(permissions),
      'POST /api/v1/roles': () => json({ ...roles[1], code: 'CUSTOM_NEW' }, 201),
    })
    renderApp('/roles')
    await userEvent.click(await screen.findByRole('button', { name: 'Copy Staff' }))
    const dialog = await screen.findByRole('dialog', { name: 'New role from Staff' })
    expect(within(dialog).getByLabelText('Role name')).toHaveValue('Staff (copy)')
    expect(within(dialog).getByLabelText('Products access')).toHaveValue('view')

    const products = within(dialog).getByLabelText('Products access').closest('fieldset')!
    await userEvent.click(within(products).getByRole('button', { name: 'Choose exactly' }))
    await userEvent.click(within(products).getByRole('checkbox', { name: /Create and change products/ }))
    expect(within(dialog).getByLabelText('Products access')).toHaveValue('full')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create role' }))

    await waitFor(() => expect(fetch.mock.calls.some(([url, init]) => String(url).endsWith('/api/v1/roles') && init?.method === 'POST')).toBe(true))
    const post = fetch.mock.calls.find(([url, init]) => String(url).endsWith('/api/v1/roles') && init?.method === 'POST')!
    expect((JSON.parse(String(post[1]!.body)) as { permissions: string[] }).permissions.sort()).toEqual(['products.manage', 'products.view'])
  })

  it('does not delete a role that people still have', async () => {
    const fetch = mockApi({
      'GET /api/v1/me/context': owner,
      'GET /api/v1/roles': () => json(roles),
      'GET /api/v1/permissions': () => json(permissions),
      'DELETE /api/v1/roles/CUSTOM_BBB': () => new Response(null, { status: 204 }),
    })
    renderApp('/roles')
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Packer' }))
    expect(await screen.findByText('1 user(s) have this role. Give them another role first.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete role' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    await userEvent.click(screen.getByRole('button', { name: 'Delete Unused' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Delete role' }))
    await waitFor(() => expect(fetch.mock.calls.some(([url, init]) => String(url).endsWith('/roles/CUSTOM_BBB') && init?.method === 'DELETE')).toBe(true))
  })

  it('shows no change buttons to someone who may only look', async () => {
    mockApi({
      'GET /api/v1/me/context': () => json(meContext({ permissions: ['users.view'] })),
      'GET /api/v1/roles': () => json(roles),
      'GET /api/v1/permissions': () => json(permissions),
    })
    renderApp('/roles')
    await screen.findByText('Packer')
    expect(screen.queryByRole('button', { name: 'New role' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit Packer' })).not.toBeInTheDocument()
  })
})
