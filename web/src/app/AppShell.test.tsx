import type { TokenResponse } from '@ims/shared'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { api } from '@/lib/api'
import { auth } from '@/lib/auth'
import { queryClient } from '@/lib/queryClient'
import { json, meContext, mockApi, platformContext, problem, renderApp, signIn } from '@/test/renderApp'

const systemInfo = {
  'GET /api/v1/system/info': () => json({ name: 'Smart Inventory Management System API', version: '0.1.0+41a3f6e', healthCheck: 'database' }),
  'GET /health/ready': () => new Response('Healthy', { status: 200 }),
}

function navLabels() {
  return within(screen.getByRole('navigation', { name: 'Main navigation' }))
    .getAllByRole('link')
    .map((link) => link.textContent)
}

describe('signing in and out', () => {
  beforeEach(() => auth.reset())

  it('sends a signed-out visitor to the sign-in page', async () => {
    mockApi({ ...systemInfo })
    renderApp('/users')
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
  })

  it('restores the session from the refresh cookie after a reload', async () => {
    auth.reset({ status: 'loading' })
    const tokens: TokenResponse = {
      accessToken: 'fresh',
      accessTokenExpiresAt: '2026-12-26T10:15:00Z',
      refreshToken: null,
      refreshTokenExpiresAt: null,
      requires: null,
      user: { id: 'u-1', fullName: 'Asha Patel', userName: 'asha', tenantId: 't-1', isPlatformAdmin: false },
    }
    const fetch = mockApi({
      ...systemInfo,
      'POST /api/v1/auth/refresh': () => json(tokens),
      'GET /api/v1/me/context': () => json(meContext({ permissions: ['dashboard.view'] })),
    })
    renderApp('/')
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument()
    const refresh = fetch.mock.calls.find(([url]) => String(url).endsWith('/auth/refresh'))
    expect(JSON.parse(String(refresh?.[1]?.body))).toEqual({ clientType: 'web' })
    const me = fetch.mock.calls.find(([url]) => String(url).endsWith('/me/context'))
    expect((me![1]!.headers as Record<string, string>).Authorization).toBe('Bearer fresh')
  })

  it('shows the sign-in page when the refresh cookie is no longer valid', async () => {
    auth.reset({ status: 'loading' })
    mockApi({ 'POST /api/v1/auth/refresh': () => problem(401, 'invalid_refresh_token', 'Your session has ended. Sign in again.') })
    renderApp('/')
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
  })

  it('signs in, then goes back to the page that asked for it', async () => {
    const fetch = mockApi({
      'POST /api/v1/auth/login': () =>
        json({
          accessToken: 'a',
          accessTokenExpiresAt: '',
          refreshToken: null,
          refreshTokenExpiresAt: null,
          requires: null,
          user: { id: 'u-1', fullName: 'Asha Patel', userName: 'asha', tenantId: 't-1', isPlatformAdmin: false },
        }),
      'GET /api/v1/me/context': () => json(meContext({ permissions: ['settings.view'] })),
      'GET /api/v1/settings/business': () =>
        json({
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
        }),
    })
    renderApp('/settings')
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText('User name'), 'asha')
    await user.type(screen.getByLabelText('Password'), 'secret-password-1')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(await screen.findByRole('heading', { name: 'Business Settings' })).toBeInTheDocument()
    const login = fetch.mock.calls.find(([url]) => String(url).endsWith('/auth/login'))
    expect(JSON.parse(String(login?.[1]?.body))).toMatchObject({ userName: 'asha', password: 'secret-password-1', clientType: 'web' })
  })

  it('asks the server for a sign-in that ends with the browser when Remember me is not ticked', async () => {
    const fetch = mockApi({
      'POST /api/v1/auth/login': () =>
        json({ accessToken: 'a', accessTokenExpiresAt: '', refreshToken: null, refreshTokenExpiresAt: null, requires: null, user: { id: 'u-1', fullName: 'Asha Patel', userName: 'asha', tenantId: 't-1', isPlatformAdmin: false } }),
      'GET /api/v1/me/context': () => json(meContext({ permissions: ['dashboard.view'] })),
    })
    renderApp('/login')
    const user = userEvent.setup()
    const remember = await screen.findByRole('checkbox', { name: 'Remember me' })
    expect(remember).toBeChecked()
    await user.type(screen.getByLabelText('User name'), 'asha')
    await user.type(screen.getByLabelText('Password'), 'secret-password-1')
    await user.click(remember)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument()
    const login = fetch.mock.calls.find(([url]) => String(url).endsWith('/auth/login'))
    expect(new Headers(login?.[1]?.headers).get('X-Remember-Me')).toBe('no')
    expect(localStorage.getItem('ims.rememberMe')).toBe('0')
    localStorage.removeItem('ims.rememberMe')
  })

  it('asks for the authenticator code when the account has two-factor sign-in', async () => {
    let attempts = 0
    const fetch = mockApi({
      'POST /api/v1/auth/login': ({ body }) => {
        attempts++
        return (body as { twoFactorCode: string | null }).twoFactorCode
          ? json({ accessToken: 'a', accessTokenExpiresAt: '', refreshToken: null, refreshTokenExpiresAt: null, requires: null, user: { id: 'sa-1', fullName: 'Platform Admin', userName: 'superadmin', tenantId: null, isPlatformAdmin: true } })
          : problem(401, 'two_factor_required', 'Enter the code from your authenticator app.')
      },
      'GET /api/v1/me/context': () => json(platformContext(['platform.tenants.view'])),
      'GET /api/v1/platform/dashboard': () =>
        json({
          businesses: { total: 0, pending: 0, active: 0, suspended: 0, deactivated: 0, newLast30Days: 0 },
          users: { total: 0, active: 0, signedInToday: 0, signedInLast7Days: 0 },
          plans: [],
          waiting: [],
          newest: [],
        }),
    })
    renderApp('/login')
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText('User name'), 'superadmin')
    await user.type(screen.getByLabelText('Password'), 'secret-password-1')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(await screen.findByText('Enter the code from your authenticator app.')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Authenticator code'), '123 456')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(await screen.findByRole('heading', { name: 'Platform dashboard' })).toBeInTheDocument()
    expect(attempts).toBe(2)
    const last = fetch.mock.calls.filter(([url]) => String(url).endsWith('/auth/login')).at(-1)
    expect(JSON.parse(String(last?.[1]?.body))).toMatchObject({ twoFactorCode: '123456' })
  })

  it('signs in with a one-time backup code when the phone is lost', async () => {
    const fetch = mockApi({
      'POST /api/v1/auth/login': ({ body }) => {
        const sent = body as { twoFactorCode: string | null; backupCode: string | null }
        if (sent.backupCode === 'WRONG-CODE1') return problem(401, 'invalid_backup_code', 'The backup code is not valid or was already used.')
        return sent.backupCode
          ? json({ accessToken: 'a', accessTokenExpiresAt: '', refreshToken: null, refreshTokenExpiresAt: null, requires: null, user: { id: 'sa-1', fullName: 'Platform Admin', userName: 'superadmin', tenantId: null, isPlatformAdmin: true } })
          : problem(401, 'two_factor_required', 'Enter the code from your authenticator app.')
      },
      'GET /api/v1/me/context': () => json(platformContext(['platform.tenants.view'])),
      'GET /api/v1/platform/dashboard': () =>
        json({ businesses: { total: 0, pending: 0, active: 0, suspended: 0, deactivated: 0, newLast30Days: 0 }, users: { total: 0, active: 0, signedInToday: 0, signedInLast7Days: 0 }, plans: [], waiting: [], newest: [] }),
    })
    renderApp('/login')
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText('User name'), 'superadmin')
    await user.type(screen.getByLabelText('Password'), 'secret-password-1')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    await user.click(await screen.findByRole('button', { name: 'Lost your phone? Use a backup code' }))
    expect(screen.queryByLabelText('Authenticator code')).not.toBeInTheDocument()
    await user.type(screen.getByLabelText('Backup code'), 'WRONG-CODE1')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByText('The backup code is not valid or was already used.')).toBeInTheDocument()

    await user.clear(screen.getByLabelText('Backup code'))
    await user.type(screen.getByLabelText('Backup code'), 'AAAAA-22222')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('heading', { name: 'Platform dashboard' })).toBeInTheDocument()
    const last = fetch.mock.calls.filter(([url]) => String(url).endsWith('/auth/login')).at(-1)
    expect(JSON.parse(String(last?.[1]?.body))).toMatchObject({ backupCode: 'AAAAA-22222', twoFactorCode: null })
  })

  it('sends a user with a temporary password to choose a new one before anything else', async () => {
    mockApi({
      'POST /api/v1/auth/login': () =>
        json({ accessToken: 'limited', accessTokenExpiresAt: '', refreshToken: null, refreshTokenExpiresAt: null, requires: 'password_change', user: { id: 'u-1', fullName: 'Asha Patel', userName: 'asha', tenantId: 't-1', isPlatformAdmin: false } }),
    })
    const { router } = renderApp('/login')
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText('User name'), 'asha')
    await user.type(screen.getByLabelText('Password'), 'Temporary-1x')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(await screen.findByRole('heading', { name: 'Choose a new password' })).toBeInTheDocument()
    await router.navigate('/users')
    await waitFor(() => expect(router.state.location.pathname).toBe('/setup'))
    expect(screen.getByRole('heading', { name: 'Choose a new password' })).toBeInTheDocument()
  })

  it('logs out: tells the server and returns to the sign-in page', async () => {
    signIn()
    const fetch = mockApi({
      ...systemInfo,
      'GET /api/v1/me/context': () => json(meContext({ permissions: ['dashboard.view'] })),
      'POST /api/v1/auth/logout': () => new Response(null, { status: 204 }),
    })
    renderApp('/')
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Logout' }))
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
    expect(fetch.mock.calls.some(([url, init]) => String(url).endsWith('/auth/logout') && init?.method === 'POST')).toBe(true)
    expect(auth.accessToken).toBeNull()
  })
})

describe('menus and pages follow the business features and user permissions', () => {
  beforeEach(() => signIn())

  it('shows only modules that are enabled for the business AND allowed for the user', async () => {
    mockApi({
      ...systemInfo,
      'GET /api/v1/me/context': () =>
        json(
          meContext({
            enabledFeatures: ['PRODUCTS', 'INVENTORY', 'AUDIT_LOGS'],
            // inventory.view missing: Inventory stays hidden although the feature is on.
            // purchases.view granted: Purchases stays hidden because the feature is off.
            permissions: ['dashboard.view', 'products.view', 'purchases.view', 'users.view', 'audit.view'],
          }),
        ),
    })
    renderApp('/')
    await screen.findByRole('heading', { name: 'Dashboard' })
    expect(navLabels()).toEqual(['Dashboard', 'Products', 'User Management', 'Roles', 'Audit Logs'])
    expect(screen.getByTestId('context-label')).toHaveTextContent('Sharma Stores · Main branch')
  })

  it('marks the current page as active', async () => {
    mockApi({ ...systemInfo, 'GET /api/v1/me/context': () => json(meContext({ permissions: ['dashboard.view'] })) })
    renderApp('/')
    await screen.findByRole('heading', { name: 'Dashboard' })
    expect(within(screen.getByRole('navigation', { name: 'Main navigation' })).getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page')
  })

  it('explains a feature the business has not enabled, even when typed into the address bar', async () => {
    mockApi({ 'GET /api/v1/me/context': () => json(meContext({ permissions: ['audit.view', 'purchases.view'] })) })
    renderApp('/audit')
    expect(await screen.findByRole('heading', { name: 'This feature is not enabled' })).toBeInTheDocument()
  })

  it('explains a missing permission', async () => {
    mockApi({ 'GET /api/v1/me/context': () => json(meContext({ enabledFeatures: ['PRODUCTS'], permissions: [] })) })
    renderApp('/users')
    expect(await screen.findByRole('heading', { name: 'You do not have access to this page' })).toBeInTheDocument()
  })

  it('shows a phase placeholder for allowed modules that are not built yet', async () => {
    mockApi({ 'GET /api/v1/me/context': () => json(meContext({ enabledFeatures: ['PURCHASES'], permissions: ['purchases.view'] })) })
    renderApp('/purchases/orders')
    expect(await screen.findByRole('heading', { name: 'Purchases is not built yet' })).toBeInTheDocument()
    expect(screen.getByText('It is scheduled for Phase 4 of the roadmap.')).toBeInTheDocument()
  })

  it('handles unknown addresses without crashing', async () => {
    mockApi({ 'GET /api/v1/me/context': () => json(meContext()) })
    renderApp('/no-such-page')
    expect(await screen.findByRole('heading', { name: 'This page is not built yet' })).toBeInTheDocument()
  })

  it('reloads menus when the server reports a newer context version (a feature was switched)', async () => {
    let version = 1
    mockApi({
      ...systemInfo,
      'GET /api/v1/me/context': () =>
        json(
          meContext({ contextVersion: version, enabledFeatures: version > 1 ? ['PRODUCTS'] : [], permissions: ['dashboard.view', 'products.view'] }),
          200,
          { 'X-Context-Version': String(version) },
        ),
      'GET /api/v1/roles': () => json([], 200, { 'X-Context-Version': String(version) }),
    })
    renderApp('/')
    await screen.findByRole('heading', { name: 'Dashboard' })
    expect(navLabels()).toEqual(['Dashboard'])

    version = 2 // e.g. a Super Admin switched PRODUCTS on; the next API answer carries the new version
    await api.getJson('/api/v1/roles')
    await waitFor(() => expect(navLabels()).toEqual(['Dashboard', 'Products']))
  })

  it('sends a platform administrator to the platform dashboard, with the platform menu', async () => {
    signIn({ user: { id: 'sa-1', fullName: 'Platform Admin', userName: 'superadmin', tenantId: null, isPlatformAdmin: true } })
    mockApi({
      'GET /api/v1/me/context': () => json(platformContext(['platform.tenants.view', 'platform.audit.view'])),
      'GET /api/v1/platform/dashboard': () =>
        json({
          businesses: { total: 0, pending: 0, active: 0, suspended: 0, deactivated: 0, newLast30Days: 0 },
          users: { total: 0, active: 0, signedInToday: 0, signedInLast7Days: 0 },
          plans: [],
          waiting: [],
          newest: [],
        }),
    })
    renderApp('/')
    expect(await screen.findByRole('heading', { name: 'Platform dashboard' })).toBeInTheDocument()
    expect(navLabels()).toEqual(['Dashboard', 'Businesses', 'Plans', 'Features', 'System', 'Platform audit'])
    expect(screen.getByTestId('context-label')).toHaveTextContent('Platform administration')
    expect(queryClient.getQueryData(['me', 'context'])).toBeDefined()
  })
})
