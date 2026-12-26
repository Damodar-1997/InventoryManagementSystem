import type { MeContext } from '@ims/shared'
import { QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { vi } from 'vitest'
import { routes } from '@/app/router'
import { auth, type AuthState } from '@/lib/auth'
import { queryClient } from '@/lib/queryClient'

export type Handler = (request: { url: URL; body: unknown; headers: Record<string, string> }) => Response | Promise<Response>

export function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': status >= 400 ? 'application/problem+json' : 'application/json', ...headers },
  })
}

export function problem(status: number, code: string, detail: string, extensions: Record<string, unknown> = {}) {
  return json({ status, code, detail, ...extensions }, status)
}

/**
 * A fake API: handlers keyed by "METHOD /path" (no query string). Unknown requests fail the test loudly.
 * Returns the fetch spy so tests can inspect what was sent.
 */
export function mockApi(handlers: Record<string, Handler>) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = new URL(String(input), 'http://localhost')
    const method = (init?.method ?? 'GET').toUpperCase()
    const handler = handlers[`${method} ${url.pathname}`]
    if (!handler) throw new Error(`Unexpected request ${method} ${url.pathname}`)
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined
    return handler({ url, body, headers: (init?.headers ?? {}) as Record<string, string> })
  })
}

export function meContext(overrides: Partial<MeContext> = {}): MeContext {
  return {
    user: { id: 'u-1', fullName: 'Asha Patel', userName: 'asha', email: null, isPlatformAdmin: false, twoFactorEnabled: false },
    tenant: {
      id: 't-1',
      code: 'SHARMA',
      displayName: 'Sharma Stores',
      legalName: 'Sharma Stores Pvt Ltd',
      gstScheme: 'regular',
      stateCode: '27',
      currencyCode: 'INR',
      timeZone: 'Asia/Kolkata',
    },
    branches: [{ id: 'b-1', code: 'MAIN', name: 'Main branch', isDefault: true }],
    defaultBranchId: 'b-1',
    enabledFeatures: [],
    permissions: [],
    contextVersion: 1,
    ...overrides,
  }
}

export const platformContext = (permissions: string[]) =>
  meContext({
    user: { id: 'sa-1', fullName: 'Platform Admin', userName: 'superadmin', email: null, isPlatformAdmin: true, twoFactorEnabled: true },
    tenant: null,
    branches: [],
    defaultBranchId: null,
    permissions,
  })

export function signIn(state: Partial<AuthState> = {}) {
  auth.reset({ status: 'signedIn', accessToken: 'test-token', user: { id: 'u-1', fullName: 'Asha Patel', userName: 'asha', tenantId: 't-1', isPlatformAdmin: false }, requires: null, ...state })
}

/** Renders the real route tree at `path` with an empty cache. Call signIn() (or auth.reset()) first. */
export function renderApp(path = '/') {
  queryClient.clear()
  queryClient.setDefaultOptions({ queries: { retry: false, staleTime: 30_000, refetchOnWindowFocus: false } })
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { ...view, router }
}
