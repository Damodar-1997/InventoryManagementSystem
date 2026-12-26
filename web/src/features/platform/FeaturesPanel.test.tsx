import type { TenantFeature } from '@ims/shared'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { json, mockApi, platformContext, problem, renderApp, signIn } from '@/test/renderApp'

const tenantId = '0193f1aa-0000-7000-8000-000000000001'
const base = `/api/v1/platform/tenants/${tenantId}`

function feature(code: string, name: string, overrides: Partial<TenantFeature> = {}): TenantFeature {
  return {
    code,
    name,
    module: 'Operations',
    description: null,
    isCore: false,
    isSwitchedOn: false,
    isEffective: false,
    requiresAll: [],
    unmetGroups: [],
    enabledDependents: [],
    modifiedAt: null,
    ...overrides,
  }
}

const features = [
  feature('PRODUCTS', 'Products', { isCore: true, isSwitchedOn: true, isEffective: true, module: 'Core' }),
  feature('INVENTORY', 'Inventory', { isSwitchedOn: true, isEffective: true, enabledDependents: ['BATCH_TRACKING'] }),
  feature('BATCH_TRACKING', 'Batch tracking', { isSwitchedOn: true, isEffective: true, requiresAll: [['INVENTORY']] }),
  feature('EXPIRY', 'Expiry tracking', { requiresAll: [['BATCH_TRACKING']] }),
  feature('STOCK_TRANSFER', 'Stock transfer', { requiresAll: [['MULTI_BRANCH', 'MULTI_WAREHOUSE']] }),
  feature('MULTI_BRANCH', 'Multiple branches'),
  feature('MULTI_WAREHOUSE', 'Multiple warehouses'),
]

const tenantDetail = {
  id: tenantId,
  code: 'SHARMA',
  status: 'active',
  statusReason: null,
  planCode: 'STANDARD',
  contextVersion: 3,
  createdAt: '2026-12-01T10:00:00Z',
  profile: {
    legalName: 'Sharma Stores Pvt Ltd',
    displayName: 'Sharma Stores',
    addressLine1: null,
    addressLine2: null,
    city: null,
    postalCode: null,
    phone: null,
    email: null,
    timeZone: 'Asia/Kolkata',
    currencyCode: 'INR',
    fiscalYearStartMonth: 4,
    gstScheme: 'unregistered',
    gstin: null,
    pan: null,
    stateCode: null,
  },
}

function api(change: (body: Record<string, unknown>, code: string) => Response) {
  return mockApi({
    'GET /api/v1/me/context': () => json(platformContext(['platform.tenants.view', 'platform.tenants.manage', 'platform.features.manage'])),
    [`GET ${base}`]: () => json(tenantDetail),
    [`GET ${base}/features`]: () => json({ tenantId, contextVersion: 3, features }),
    [`GET ${base}/features/history`]: () => json({ items: [], page: 1, pageSize: 20, totalCount: 0 }),
    'GET /api/v1/platform/plans': () => json([]),
    [`PUT ${base}/features/INVENTORY`]: ({ body }) => change(body as Record<string, unknown>, 'INVENTORY'),
    [`PUT ${base}/features/EXPIRY`]: ({ body }) => change(body as Record<string, unknown>, 'EXPIRY'),
    [`PUT ${base}/features/STOCK_TRANSFER`]: ({ body }) => change(body as Record<string, unknown>, 'STOCK_TRANSFER'),
  })
}

async function openFeatures() {
  const user = userEvent.setup()
  renderApp(`/platform/tenants/${tenantId}`)
  await user.click(await screen.findByRole('tab', { name: 'Features' }))
  await screen.findByRole('switch', { name: 'Expiry tracking off' })
  return user
}

describe('Super Admin feature management', () => {
  beforeEach(() =>
    signIn({ user: { id: 'sa-1', fullName: 'Platform Admin', userName: 'superadmin', tenantId: null, isPlatformAdmin: true } }),
  )

  it('lists features by module with their state and dependencies; core features cannot be switched off', async () => {
    api(() => json({ changes: [], contextVersion: 3 }))
    await openFeatures()

    expect(screen.getByRole('switch', { name: 'Products on' })).toBeDisabled()
    expect(screen.getByText('Core · always on')).toBeInTheDocument()
    expect(screen.getByText('Needs: (Multiple branches or Multiple warehouses)')).toBeInTheDocument()
    expect(screen.getByText('Used by: Batch tracking')).toBeInTheDocument()
  })

  it('offers to switch off dependents too when the server refuses (has_dependents), and keeps the remarks', async () => {
    const sent: Record<string, unknown>[] = []
    api((body) => {
      sent.push(body)
      return body.cascadeDisable
        ? json({ changes: [{ code: 'BATCH_TRACKING', enabled: false, source: 'cascade' }, { code: 'INVENTORY', enabled: false, source: 'manual' }], contextVersion: 4 })
        : problem(422, 'has_dependents', 'Other features need INVENTORY.', { feature: 'INVENTORY', dependents: ['BATCH_TRACKING'] })
    })
    const user = await openFeatures()

    await user.click(screen.getByRole('switch', { name: 'Inventory on' }))
    const dialog = await screen.findByRole('dialog', { name: 'Switch off Inventory?' })
    expect(within(dialog).getByText(/Existing records are kept/)).toBeInTheDocument()
    await user.type(within(dialog).getByLabelText('Remarks'), 'Customer downgraded')
    await user.click(within(dialog).getByRole('button', { name: 'Switch off' }))

    expect(await within(dialog).findByText(/would be switched off too: Batch tracking/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Switch off all of them' }))

    expect(await screen.findByText(/Saved: Batch tracking off, Inventory off/)).toBeInTheDocument()
    expect(sent).toEqual([
      { enable: false, remarks: 'Customer downgraded' },
      { enable: false, remarks: 'Customer downgraded', cascadeDisable: true },
    ])
  })

  it('offers to switch on missing requirements (missing_dependencies)', async () => {
    const sent: Record<string, unknown>[] = []
    api((body) => {
      sent.push(body)
      return body.autoEnableDependencies
        ? json({ changes: [{ code: 'MULTI_BRANCH', enabled: true, source: 'cascade' }, { code: 'STOCK_TRANSFER', enabled: true, source: 'manual' }], contextVersion: 4 })
        : problem(422, 'missing_dependencies', 'STOCK_TRANSFER needs other features first.', {
            feature: 'STOCK_TRANSFER',
            missing: [['MULTI_BRANCH', 'MULTI_WAREHOUSE']],
          })
    })
    const user = await openFeatures()

    await user.click(screen.getByRole('switch', { name: 'Stock transfer off' }))
    const dialog = await screen.findByRole('dialog', { name: 'Switch on Stock transfer?' })
    await user.click(within(dialog).getByRole('button', { name: 'Switch on' }))
    expect(await within(dialog).findByText(/needs \(Multiple branches or Multiple warehouses\)/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Switch on with requirements' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(sent.at(-1)).toEqual({ enable: true, remarks: null, autoEnableDependencies: true })
  })

  it('shows other refusals as they are, e.g. a feature still in use', async () => {
    api(() => problem(422, 'feature_in_use', 'Deactivate the extra branches before switching off Multiple Branches.'))
    const user = await openFeatures()

    await user.click(screen.getByRole('switch', { name: 'Inventory on' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Switch off' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Deactivate the extra branches before switching off Multiple Branches.')
  })
})
