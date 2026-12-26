import type { UserDetail } from '@ims/shared'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { json, meContext, mockApi, platformContext, renderApp, signIn } from '@/test/renderApp'

const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))
const picture = () => new Response(png, { headers: { 'content-type': 'image/png' } })
const pngFile = (name = 'photo.png') => new File([png], name, { type: 'image/png' })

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
  overrides: [],
  branchIds: [],
  effectivePermissions: [],
  createdAt: '2026-12-01T10:00:00Z',
}

describe('business logo and profile pictures', () => {
  beforeEach(() => signIn())

  it('shows the business name and logo in the menu, without the app name, and the user\'s own picture', async () => {
    const base = meContext({ permissions: ['dashboard.view'] })
    mockApi({
      'GET /api/v1/me/context': () => json({ ...base, user: { ...base.user, photoId: 'f-photo' }, tenant: { ...base.tenant!, logoId: 'f-logo' } }),
      'GET /api/v1/me/logo': picture,
      'GET /api/v1/me/photo': picture,
    })
    renderApp('/')
    await screen.findByRole('heading', { name: 'Dashboard' })
    const sidebar = screen.getByTestId('business-name').closest('aside') ?? document.body
    expect(screen.getByTestId('business-name')).toHaveTextContent('Sharma Stores')
    expect(within(sidebar).queryByText('Inventory', { exact: true })).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('business-logo')).toHaveAttribute('src', expect.stringMatching(/^data:image\/png/)))
    await waitFor(() => expect(sidebar.querySelector('a[href="/account"] img')).toHaveAttribute('src', expect.stringMatching(/^data:image\/png/)))
  })

  it('lets an administrator upload and remove a user\'s profile picture', async () => {
    let user = { ...ravi }
    const uploads: FormData[] = []
    mockApi({
      'GET /api/v1/me/context': () => json(meContext({ permissions: ['users.view', 'users.manage'] })),
      'GET /api/v1/users/u-2': () => json(user),
      'GET /api/v1/roles': () => json([]),
      'GET /api/v1/permissions': () => json([]),
      'GET /api/v1/users/u-2/photo': picture,
      'PUT /api/v1/users/u-2/photo': () => {
        user = { ...user, photoId: 'f-1' }
        return json({ pictureId: 'f-1' })
      },
      'DELETE /api/v1/users/u-2/photo': () => {
        user = { ...user, photoId: null }
        return json({ pictureId: null })
      },
    })
    const fetch = (globalThis.fetch as unknown as { mock: { calls: [RequestInfo, RequestInit?][] } }).mock
    renderApp('/users/u-2')
    await screen.findByRole('heading', { name: 'Ravi Kumar' })
    expect(screen.queryByRole('img', { name: 'Profile picture' })).not.toBeInTheDocument()

    await userEvent.upload(screen.getByLabelText('Choose profile picture'), pngFile())
    expect(await screen.findByRole('img', { name: 'Profile picture' })).toHaveAttribute('src', expect.stringMatching(/^data:image\/png/))
    for (const [input, init] of fetch.calls) if (String(input).endsWith('/users/u-2/photo') && init?.method === 'PUT') uploads.push(init.body as FormData)
    expect(uploads).toHaveLength(1)
    expect((uploads[0]!.get('file') as File).name).toBe('photo.png')

    await userEvent.click(screen.getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(screen.queryByRole('img', { name: 'Profile picture' })).not.toBeInTheDocument())
  })

  it('refuses a file that is not a picture before sending it', async () => {
    mockApi({
      'GET /api/v1/me/context': () => json(meContext({ permissions: ['users.view', 'users.manage'] })),
      'GET /api/v1/users/u-2': () => json(ravi),
      'GET /api/v1/roles': () => json([]),
      'GET /api/v1/permissions': () => json([]),
    })
    renderApp('/users/u-2')
    await screen.findByRole('heading', { name: 'Ravi Kumar' })
    await userEvent.upload(screen.getByLabelText('Choose profile picture'), new File(['hello'], 'notes.txt', { type: 'text/plain' }), { applyAccept: false })
    expect(await screen.findByText('Choose a JPEG, PNG or WebP picture.')).toBeInTheDocument()
  })

  it('lets the Super Admin add a logo while creating a business', async () => {
    const uploaded: string[] = []
    mockApi({
      'GET /api/v1/me/context': () => json(platformContext(['platform.tenants.view', 'platform.tenants.manage'])),
      'GET /api/v1/platform/tenants': () => json({ items: [], page: 1, pageSize: 25, totalCount: 0 }),
      'GET /api/v1/platform/plans': () => json([]),
      'POST /api/v1/platform/tenants': () => json({ id: 't-9' }, 201),
      'PUT /api/v1/platform/tenants/t-9/logo': () => {
        uploaded.push('t-9')
        return json({ pictureId: 'f-9' })
      },
      'GET /api/v1/platform/tenants/t-9': () => json({}, 404),
    })
    renderApp('/platform/tenants')
    await userEvent.click(await screen.findByRole('button', { name: /New business/ }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Legal name'), 'Gupta Traders')
    await userEvent.type(within(dialog).getByLabelText(/Business code/), 'GUPTA')
    await userEvent.upload(within(dialog).getByLabelText('Business logo (optional)'), pngFile('logo.png'))
    await userEvent.type(within(dialog).getByLabelText('Full name'), 'Mohan Gupta')
    await userEvent.type(within(dialog).getByLabelText('User name'), 'mohan')
    await userEvent.type(within(dialog).getByLabelText(/Temporary password/), 'welcome12345')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create business' }))
    await waitFor(() => expect(uploaded).toEqual(['t-9']))
  })
})
