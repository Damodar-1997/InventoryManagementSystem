import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { json, meContext, mockApi, renderApp, signIn } from '@/test/renderApp'

describe('language of the screens', () => {
  it('can be chosen on the sign-in page and is kept on this computer', async () => {
    mockApi({})
    renderApp('/login')
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Language' }), 'te')
    expect(await screen.findByRole('heading', { name: 'సైన్ ఇన్' })).toBeInTheDocument()
    expect(screen.getByLabelText('పాస్‌వర్డ్')).toBeInTheDocument()
    expect(localStorage.getItem('ims.language')).toBe('te')
    expect(document.documentElement.lang).toBe('te')
  })

  it("follows the signed-in user's saved language, and saves a new choice for them", async () => {
    signIn()
    const fetch = mockApi({
      'GET /api/v1/me/context': () =>
        json(meContext({ user: { ...meContext().user, language: 'hi' }, permissions: ['users.view'], enabledFeatures: [] })),
      'PUT /api/v1/me/language': () => new Response(null, { status: 204 }),
    })
    renderApp('/users')
    expect(await screen.findByRole('link', { name: 'यूज़र प्रबंधन' })).toBeInTheDocument()

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'भाषा' }), 'en')
    expect(await screen.findByRole('link', { name: 'User Management' })).toBeInTheDocument()
    await waitFor(() =>
      expect(fetch.mock.calls.some(([url, init]) => String(url).endsWith('/api/v1/me/language') && init?.method === 'PUT' && String(init.body).includes('"en"'))).toBe(true),
    )
  })
})
