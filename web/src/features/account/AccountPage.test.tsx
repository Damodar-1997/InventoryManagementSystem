import { screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { json, meContext, mockApi, renderApp, signIn } from '@/test/renderApp'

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
