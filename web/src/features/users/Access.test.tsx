import type { PermissionView, UserDetail } from '@ims/shared'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { json, meContext, mockApi, renderApp, signIn } from '@/test/renderApp'

const ravi: UserDetail = {
  id: 'u-2',
  fullName: 'Ravi Kumar',
  userName: 'ravi',
  email: null,
  isActive: true,
  mustChangePassword: false,
  isLockedOut: false,
  roles: ['BILLING_OPERATOR'],
  lastLoginAt: null,
  photoId: null,
  phone: null,
  defaultBranchId: null,
  // An exception set while Suppliers was on: it must survive while Suppliers is off.
  overrides: [{ code: 'suppliers.view', isGranted: true }],
  branchIds: [],
  effectivePermissions: [],
  createdAt: '2026-12-01T10:00:00Z',
}

const permissions: PermissionView[] = [
  { code: 'sales.invoice.create', featureCode: 'SALES', description: 'Create invoices.', featureEnabled: true },
  { code: 'suppliers.view', featureCode: 'SUPPLIERS', description: 'See suppliers and their ledger.', featureEnabled: false },
  { code: 'inventory.transfer', featureCode: 'STOCK_TRANSFER', description: 'Create and dispatch stock transfers.', featureEnabled: false },
]

describe('roles and permissions of a user', () => {
  beforeEach(() => signIn())

  it('hides the permissions of features the business has turned off, and keeps their exceptions when saving', async () => {
    const saved: unknown[] = []
    mockApi({
      'GET /api/v1/me/context': () => json(meContext({ permissions: ['users.view', 'users.manage'] })),
      'GET /api/v1/users/u-2': () => json(ravi),
      'GET /api/v1/roles': () => json([]),
      'GET /api/v1/permissions': () => json(permissions),
      'PUT /api/v1/users/u-2/permissions': ({ body }) => {
        saved.push(body)
        return json(ravi)
      },
    })
    renderApp('/users/u-2')
    await userEvent.click(await screen.findByRole('tab', { name: 'Roles & permissions' }))

    expect(await screen.findByText('Sales')).toBeInTheDocument()
    expect(screen.queryByText('Suppliers')).not.toBeInTheDocument()
    expect(screen.queryByText('Stock transfer')).not.toBeInTheDocument()
    expect(screen.queryByText(/feature not enabled/)).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Exception for suppliers.view')).not.toBeInTheDocument()

    await userEvent.selectOptions(screen.getByLabelText('Exception for sales.invoice.create'), 'deny')
    await userEvent.click(screen.getByRole('button', { name: 'Save exceptions' }))
    await waitFor(() =>
      expect(saved).toEqual([
        {
          overrides: [
            { code: 'suppliers.view', isGranted: true },
            { code: 'sales.invoice.create', isGranted: false },
          ],
        },
      ]),
    )
  })
})
