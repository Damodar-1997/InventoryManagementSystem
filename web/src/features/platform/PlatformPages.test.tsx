import type { FeatureCatalogItem, PlanView, PlatformDashboard, SystemStatus, TenantSummary, TenantUsage } from '@ims/shared'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { json, mockApi, platformContext, renderApp, signIn } from '@/test/renderApp'

const all = ['platform.tenants.view', 'platform.tenants.manage', 'platform.plans.manage', 'platform.audit.view']

const waitingShop: TenantSummary = {
  id: 't-9',
  code: 'NEWSHOP',
  displayName: 'New Shop',
  legalName: 'New Shop',
  status: 'pending',
  planCode: null,
  userCount: 1,
  createdAt: '2026-12-26T10:00:00Z',
  lastLoginAt: null,
}

const dashboard: PlatformDashboard = {
  businesses: { total: 12, pending: 1, active: 9, suspended: 1, deactivated: 1, newLast30Days: 3 },
  users: { total: 40, active: 38, signedInToday: 7, signedInLast7Days: 25 },
  plans: [
    { planCode: 'BASIC', planName: 'Basic', tenants: 4 },
    { planCode: 'STANDARD', planName: 'Standard', tenants: 8 },
  ],
  waiting: [waitingShop],
  newest: [waitingShop],
}

const f = (code: string, name: string, module: string, requiresAll: string[][] = [], isCore = false): FeatureCatalogItem => ({
  code,
  name,
  module,
  description: null,
  isCore,
  sortOrder: 0,
  requiresAll,
})
const catalog = [
  f('PRODUCTS', 'Product Management', 'Catalog', [], true),
  f('INVENTORY', 'Inventory Management', 'Inventory', [['PRODUCTS']]),
  f('BATCH_TRACKING', 'Batch Tracking', 'Inventory', [['INVENTORY']]),
  f('EXPIRY', 'Expiry Management', 'Inventory', [['BATCH_TRACKING']]),
  f('SALES', 'Sales and Billing', 'Sales', [['PRODUCTS']]),
]
const plans: PlanView[] = [
  { id: 'p-1', code: 'BASIC', name: 'Basic', description: 'For one shop', isDefault: false, features: ['PRODUCTS', 'SALES'], tenantCount: 4 },
  { id: 'p-2', code: 'STANDARD', name: 'Standard', description: null, isDefault: true, features: ['PRODUCTS', 'INVENTORY', 'SALES'], tenantCount: 8 },
]

describe('Super Admin pages', () => {
  beforeEach(() => signIn({ user: { id: 'sa-1', fullName: 'Platform Admin', userName: 'superadmin', tenantId: null, isPlatformAdmin: true } }))

  it('opens on the platform dashboard with counts and the businesses waiting for approval', async () => {
    mockApi({
      'GET /api/v1/me/context': () => json(platformContext(all)),
      'GET /api/v1/platform/dashboard': () => json(dashboard),
    })
    renderApp('/')
    expect(await screen.findByRole('heading', { name: 'Platform dashboard' })).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'Waiting for approval: 1' })).toHaveAttribute('href', '/platform/tenants?status=pending')
    expect(screen.getByText('3 new in the last 30 days')).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: 'New Shop' })[0]).toHaveAttribute('href', '/platform/tenants/t-9')
    expect(screen.getByText('Standard (STANDARD)')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'New business' })).toHaveAttribute('href', '/platform/tenants?new=1')
    expect(screen.getByRole('link', { name: 'New plan' })).toHaveAttribute('href', '/platform/plans?new=1')
  })

  it('creates a plan: ticking a feature ticks what it needs, and core features stay in', async () => {
    let sent: unknown
    mockApi({
      'GET /api/v1/me/context': () => json(platformContext(all)),
      'GET /api/v1/platform/plans': () => json(plans),
      'GET /api/v1/platform/features': () => json(catalog),
      'POST /api/v1/platform/plans': ({ body }) => {
        sent = body
        return json({ ...plans[0], code: 'GOLD' }, 201)
      },
    })
    const user = userEvent.setup()
    renderApp('/platform/plans')
    expect(await screen.findByText('4 businesses · 2 features')).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: /New plan/ }))

    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByLabelText('Code'), 'gold')
    await user.type(within(dialog).getByLabelText('Name'), 'Gold')
    expect(within(dialog).getByRole('checkbox', { name: /^Product Management/ })).toBeChecked()
    expect(within(dialog).getByRole('checkbox', { name: /^Product Management/ })).toBeDisabled()
    await user.click(within(dialog).getByRole('checkbox', { name: /^Expiry Management/ }))
    expect(within(dialog).getByRole('checkbox', { name: /^Batch Tracking/ })).toBeChecked()
    expect(within(dialog).getByRole('checkbox', { name: /^Inventory Management/ })).toBeChecked()

    // Unticking Inventory unticks what needs it.
    await user.click(within(dialog).getByRole('checkbox', { name: /^Inventory Management/ }))
    expect(within(dialog).getByRole('checkbox', { name: /^Expiry Management/ })).not.toBeChecked()
    await user.click(within(dialog).getByRole('checkbox', { name: /^Sales and Billing/ }))

    await user.click(within(dialog).getByRole('button', { name: 'Create plan' }))
    await waitFor(() => expect(sent).toBeDefined())
    expect(sent).toMatchObject({ code: 'GOLD', name: 'Gold', isDefault: false })
    expect([...(sent as { features: string[] }).features].sort()).toEqual(['PRODUCTS', 'SALES'])
  })

  it('shows the usage of one business on its Usage tab', async () => {
    const usage: TenantUsage = {
      tenantId: 't-9',
      users: 3,
      activeUsers: 2,
      branches: 1,
      warehouses: 1,
      products: 120,
      activeProducts: 110,
      customers: 45,
      invoices: 1500,
      invoicesLast30Days: 210,
      devices: 2,
      storedFiles: 80,
      storageBytes: 5 * 1024 * 1024,
      featuresOn: 9,
      lastSignInAt: null,
      lastActivityAt: null,
    }
    mockApi({
      'GET /api/v1/me/context': () => json(platformContext(all)),
      'GET /api/v1/platform/tenants/t-9': () =>
        json({
          id: 't-9',
          code: 'NEWSHOP',
          status: 'active',
          statusReason: null,
          planCode: 'BASIC',
          contextVersion: 1,
          createdAt: '2026-12-26T10:00:00Z',
          profile: { legalName: 'New Shop', displayName: 'New Shop', addressLine1: null, addressLine2: null, city: null, postalCode: null, phone: null, email: null, timeZone: 'Asia/Kolkata', currencyCode: 'INR', fiscalYearStartMonth: 4, gstScheme: 'unregistered', gstin: null, pan: null, stateCode: null },
        }),
      'GET /api/v1/platform/tenants/t-9/usage': () => json(usage),
    })
    const user = userEvent.setup()
    renderApp('/platform/tenants/t-9')
    await user.click(await screen.findByRole('tab', { name: 'Usage' }))
    expect(await screen.findByText('110 active of 120')).toBeInTheDocument()
    expect(screen.getByText('1,500 (210 in the last 30 days)')).toBeInTheDocument()
    expect(screen.getByText('80 · 5.0 MB')).toBeInTheDocument()
  })

  it('shows the system health', async () => {
    const status: SystemStatus = {
      appVersion: '1.2.3',
      environment: 'Production',
      serverTime: '2026-12-27T10:00:00Z',
      startedAt: '2026-12-27T08:00:00Z',
      database: { ok: true, version: '17.2', sizeBytes: 300 * 1024 * 1024, problem: null },
      messages: { emailsWaiting: 0, emailsFailedLast7Days: 2, whatsAppWaiting: 1, whatsAppFailedLast7Days: 0 },
      storedFiles: 10,
      storageBytes: 2048,
      platformEmailConfigured: false,
    }
    mockApi({
      'GET /api/v1/me/context': () => json(platformContext(all)),
      'GET /api/v1/platform/system': () => json(status),
    })
    renderApp('/platform/system')
    expect(await screen.findByText('Working')).toBeInTheDocument()
    expect(screen.getByText('300 MB')).toBeInTheDocument()
    expect(screen.getByText(/2 messages could not be sent in the last 7 days/)).toBeInTheDocument()
    expect(screen.getByText('Not set up')).toBeInTheDocument()
  })
})
