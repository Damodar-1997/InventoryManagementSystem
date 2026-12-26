import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { json, meContext, mockApi, platformContext, renderApp, signIn } from '@/test/renderApp'

describe('My account: two-factor sign-in', () => {
  beforeEach(() => signIn())

  it('offers set-up when the business has the Two-Factor feature', async () => {
    mockApi({
      'GET /api/v1/me/context': () => json(meContext({ enabledFeatures: ['PRODUCTS', 'TWO_FACTOR'] })),
      'GET /api/v1/auth/sessions': () => json([]),
    })
    renderApp('/account')
    expect(await screen.findByRole('button', { name: 'Set up two-factor sign-in' })).toBeInTheDocument()
  })

  it('explains it is off for the business instead of offering set-up', async () => {
    mockApi({
      'GET /api/v1/me/context': () => json(meContext({ enabledFeatures: ['PRODUCTS'] })),
      'GET /api/v1/auth/sessions': () => json([]),
    })
    renderApp('/account')
    expect(await screen.findByText('Two-factor sign-in is not turned on for your business.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Set up two-factor sign-in' })).not.toBeInTheDocument()
  })

  it('still shows it as on for a user who set it up before the feature was turned off', async () => {
    mockApi({
      'GET /api/v1/me/context': () =>
        json(meContext({ enabledFeatures: ['PRODUCTS'], user: { ...meContext().user, twoFactorEnabled: true } })),
      'GET /api/v1/auth/sessions': () => json([]),
    })
    renderApp('/account')
    expect(await screen.findByText('Two-factor sign-in is protecting your account.')).toBeInTheDocument()
  })
})

describe('My account: profile picture', () => {
  beforeEach(() => signIn())

  it('lets the user upload their own picture, which then shows in the menu', async () => {
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))
    let photoId: string | null = null
    const fetch = mockApi({
      'GET /api/v1/me/context': () => {
        const base = meContext()
        return json({ ...base, user: { ...base.user, photoId } })
      },
      'GET /api/v1/auth/sessions': () => json([]),
      'PUT /api/v1/me/photo': () => {
        photoId = 'f-1'
        return json({ pictureId: 'f-1' })
      },
      'GET /api/v1/me/photo': () => new Response(png, { headers: { 'content-type': 'image/png' } }),
    })
    renderApp('/account')
    await userEvent.upload(await screen.findByLabelText('Choose profile picture'), new File([png], 'me.png', { type: 'image/png' }))
    expect(await screen.findByRole('img', { name: 'Profile picture' })).toHaveAttribute('src', expect.stringMatching(/^data:image\/png/))
    expect(fetch.mock.calls.some(([url, init]) => String(url).endsWith('/api/v1/me/photo') && init?.method === 'PUT')).toBe(true)
    await waitFor(() => expect(document.querySelector('a[href="/account"] img')).toHaveAttribute('src', expect.stringMatching(/^data:image\/png/)))
  })

  it('has no picture for a platform administrator', async () => {
    mockApi({ 'GET /api/v1/me/context': () => json(platformContext([])), 'GET /api/v1/auth/sessions': () => json([]) })
    renderApp('/account')
    await screen.findByRole('heading', { name: 'My account' })
    expect(screen.queryByText('Profile picture')).not.toBeInTheDocument()
  })
})
