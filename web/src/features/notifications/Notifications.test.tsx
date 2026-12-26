import type { NotificationItem } from '@ims/shared'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { json, meContext, mockApi, renderApp, signIn } from '@/test/renderApp'

const items: NotificationItem[] = [
  {
    id: 'n-1', type: 'new_bill', severity: 'info', title: 'New bill INV/0007 · ₹240.00', body: 'Ravi Kumar · 1 item · paid in full · Main branch',
    entityType: 'sales_invoice', entityId: 'i-7', createdAt: new Date().toISOString(), readAt: null,
  },
  {
    id: 'n-2', type: 'low_stock', severity: 'warning', title: 'Low stock: Tea 250g', body: '4 PCS left in Main store · minimum 5',
    entityType: 'product', entityId: 'p-1', createdAt: '2026-12-25T10:00:00Z', readAt: '2026-12-25T11:00:00Z',
  },
]

const page = { items, page: 1, pageSize: 25, totalCount: 2 }

function withNotifications(permissions = ['notifications.view']) {
  signIn()
  let unread = 1
  const fetch = mockApi({
    'GET /api/v1/me/context': () => json(meContext({ enabledFeatures: ['NOTIFICATIONS'], permissions })),
    'GET /api/v1/notifications/unread-count': () => json({ count: unread }),
    'GET /api/v1/notifications': () => json(page),
    'POST /api/v1/notifications/read-all': () => ((unread = 0), json({ count: 0 })),
  })
  return fetch
}

describe('Notifications', () => {
  afterEach(() => vi.restoreAllMocks())

  it('shows the unread count on the bell and the latest notifications under it', async () => {
    const fetch = withNotifications()
    renderApp('/notifications')
    const bell = await screen.findByRole('button', { name: 'Notifications, 1 unread' }, { timeout: 5000 })
    await userEvent.click(bell)
    const box = await screen.findByRole('region', { name: 'Latest notifications' })
    expect(await within(box).findByText('New bill INV/0007 · ₹240.00')).toBeInTheDocument()
    expect(within(box).getByText('just now')).toBeInTheDocument()

    await userEvent.click(within(box).getByRole('button', { name: /Mark all read/ }))
    await waitFor(() => expect(fetch.mock.calls.some(([url, init]) => String(url).endsWith('/read-all') && init?.method === 'POST')).toBe(true))
    expect(await screen.findByRole('button', { name: 'Notifications' })).toBeInTheDocument()
  })

  it('lists every notification on its page with links to what it is about', async () => {
    withNotifications()
    renderApp('/notifications')
    expect(await screen.findByRole('heading', { name: 'Notifications' })).toBeInTheDocument()
    const bill = await screen.findByRole('link', { name: 'New bill INV/0007 · ₹240.00' })
    expect(bill).toHaveAttribute('href', '/sales/invoices/i-7')
    expect(screen.getByRole('link', { name: 'Low stock: Tea 250g' })).toHaveAttribute('href', '/inventory/products/p-1')
    expect(screen.getAllByRole('button', { name: 'Mark read' })).toHaveLength(1)
  })

  it('has no bell when the user may not see notifications', async () => {
    signIn()
    mockApi({
      'GET /api/v1/me/context': () => json(meContext({ enabledFeatures: ['NOTIFICATIONS'], permissions: ['settings.view'] })),
      'GET /api/v1/auth/sessions': () => json([]),
    })
    renderApp('/account')
    await screen.findByTestId('context-label')
    expect(screen.queryByRole('button', { name: /^Notifications/ })).not.toBeInTheDocument()
  })
})
