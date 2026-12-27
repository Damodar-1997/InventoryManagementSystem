import type { DeviceListItem, SyncConflictListItem } from '@ims/shared'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { json, meContext, mockApi, renderApp, signIn } from '@/test/renderApp'

const conflict: SyncConflictListItem = {
  id: 'c-1',
  clientTransactionId: 't-1',
  operation: 'sales_invoice.create',
  status: 'conflict',
  type: 'insufficient_stock',
  message: 'The server has less stock than this sale.',
  summary: 'Bill M01/26-27/0004 · Ravi · 2 items',
  amount: 236,
  deviceId: 'd-1',
  deviceName: 'Samsung A15',
  seriesCode: 'M01',
  userName: 'Asha',
  deviceCreatedAt: '2026-12-27T05:00:00Z',
  receivedAt: '2026-12-27T06:00:00Z',
  blockedBy: null,
  resolution: null,
  resolutionNotes: null,
  resolvedBy: null,
  resolvedAt: null,
  resultNumber: null,
}

const phone: DeviceListItem = {
  id: 'd-1', name: 'Samsung A15', platform: 'android', appVersion: '0.1.0', seriesCode: 'M01', registeredBy: 'Asha', lastUser: 'Asha',
  lastSyncAt: '2026-12-27T06:00:00Z', createdAt: '2026-12-20T06:00:00Z', revokedAt: null, openConflicts: 1, offlineBills: 12,
}

function withSync(permissions: string[]) {
  signIn()
  return mockApi({
    'GET /api/v1/me/context': () => json(meContext({ enabledFeatures: ['MOBILE_APP', 'OFFLINE_BILLING', 'SALES'], permissions })),
    'GET /api/v1/sync/conflicts': () => json({ items: [conflict], page: 1, pageSize: 25, totalCount: 1 }),
    'GET /api/v1/sync/conflicts/c-1': () => json({ item: conflict, payload: {}, details: null, warnings: [] }),
    'POST /api/v1/sync/conflicts/c-1/accept': () => json({ item: { ...conflict, status: 'resolved', resolution: 'accepted' }, payload: {}, details: null, warnings: [] }),
    'GET /api/v1/devices': () => json({ items: [phone], page: 1, pageSize: 25, totalCount: 1 }),
  })
}

describe('Offline sync', () => {
  afterEach(() => vi.restoreAllMocks())

  it('lets a manager accept offline work the server held, with a note', async () => {
    const fetch = withSync(['sync.conflicts.resolve'])
    renderApp('/sync')
    await userEvent.click(await screen.findByRole('button', { name: 'Bill M01/26-27/0004 · Ravi · 2 items' }, { timeout: 5000 }))
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('The server has less stock than this sale.')).toBeInTheDocument()
    await userEvent.type(within(dialog).getByLabelText('Note for the phone user (optional)'), 'Stock was in the back room')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Accept and post' }))
    await waitFor(() => {
      const call = fetch.mock.calls.find(([url, init]) => String(url).endsWith('/sync/conflicts/c-1/accept') && init?.method === 'POST')
      expect(call && JSON.parse(String(call[1]?.body))).toEqual({ notes: 'Stock was in the back room' })
    })
    // Only the Owner (devices.manage) sees the phones.
    expect(screen.queryByRole('tab', { name: 'Phones' })).not.toBeInTheDocument()
  })

  it('shows the Owner the phones and their bill series', async () => {
    withSync(['sync.conflicts.resolve', 'devices.manage'])
    renderApp('/sync')
    await userEvent.click(await screen.findByRole('tab', { name: 'Phones' }, { timeout: 5000 }))
    expect(await screen.findByText('Samsung A15')).toBeInTheDocument()
    expect(screen.getByText('M01')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Switch off' })).toBeInTheDocument()
  })
})
