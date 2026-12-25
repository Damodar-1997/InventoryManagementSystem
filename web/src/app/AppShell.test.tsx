import { screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderApp } from '@/test/renderApp'
import { navigation } from './navigation'

function mockApi({ apiUp, dbReady }: { apiUp: boolean; dbReady: boolean }) {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith('/api/v1/system/info')) {
      if (!apiUp) throw new TypeError('Failed to fetch')
      return new Response(JSON.stringify({ name: 'Inventory Management System API', version: '0.1.0+41a3f6e', healthCheck: 'database' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (url.endsWith('/health/ready')) {
      if (!apiUp) throw new TypeError('Failed to fetch')
      return new Response(dbReady ? 'Healthy' : 'Unhealthy', { status: dbReady ? 200 : 503 })
    }
    throw new Error(`Unexpected request ${url}`)
  })
}

describe('app shell', () => {
  beforeEach(() => mockApi({ apiUp: true, dbReady: true }))

  it('shows every module from the design in the sidebar, in order', () => {
    renderApp('/')
    const nav = screen.getByRole('navigation')
    const labels = within(nav).getAllByRole('link').map((link) => link.textContent)
    expect(labels).toEqual(navigation.map((item) => item.label))
  })

  it('marks the current page as active', () => {
    renderApp('/')
    expect(within(screen.getByRole('navigation')).getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page')
  })

  it('shows a phase placeholder for modules that are not built yet', () => {
    renderApp('/purchases/orders')
    expect(screen.getByRole('heading', { name: 'Purchases is not built yet' })).toBeInTheDocument()
    expect(screen.getByText('It is scheduled for Phase 4 of the roadmap.')).toBeInTheDocument()
  })

  it('handles unknown addresses without crashing', () => {
    renderApp('/no-such-page')
    expect(screen.getByRole('heading', { name: 'This page is not built yet' })).toBeInTheDocument()
  })
})

describe('system status card', () => {
  it('reports API and database as healthy', async () => {
    mockApi({ apiUp: true, dbReady: true })
    renderApp('/')
    expect(await screen.findByText('Connected · v0.1.0')).toBeInTheDocument()
    expect(await screen.findByText('Ready')).toBeInTheDocument()
  })

  it('reports the database as not ready when readiness returns 503', async () => {
    mockApi({ apiUp: true, dbReady: false })
    renderApp('/')
    expect(await screen.findByText('Connected · v0.1.0')).toBeInTheDocument()
    expect(await screen.findByText('Not ready')).toBeInTheDocument()
  })

  it('reports the API as not reachable when the network fails', async () => {
    mockApi({ apiUp: false, dbReady: false })
    renderApp('/')
    expect(await screen.findByText('Not reachable')).toBeInTheDocument()
    expect(await screen.findByText('Not ready')).toBeInTheDocument()
  })
})
