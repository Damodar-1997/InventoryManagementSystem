import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { auth } from '@/lib/auth'
import { mockApi, problem, renderApp } from '@/test/renderApp'

const noContent = () => new Response(null, { status: 204 })

describe('password boxes and forgot password', () => {
  beforeEach(() => auth.reset())
  afterEach(() => vi.restoreAllMocks())

  it('shows and hides the password with the eye button', async () => {
    mockApi({})
    renderApp('/login')
    const box = await screen.findByLabelText('Password')
    await userEvent.type(box, 'secret-pass-1')
    expect(box).toHaveAttribute('type', 'password')
    await userEvent.click(screen.getByRole('button', { name: 'Show password' }))
    expect(box).toHaveAttribute('type', 'text')
    await userEvent.click(screen.getByRole('button', { name: 'Hide password' }))
    expect(box).toHaveAttribute('type', 'password')
  })

  it('sends a code, then sets a new password with it and goes back to sign in', async () => {
    const fetch = mockApi({
      'POST /api/v1/auth/forgot-password': noContent,
      'POST /api/v1/auth/reset-password': ({ body }) =>
        (body as { code: string }).code === '123456' ? noContent() : problem(400, 'validation_failed', 'The code is wrong or has expired. Ask for a new code.'),
    })
    renderApp('/login')
    await userEvent.type(await screen.findByLabelText('User name'), 'asha')
    await userEvent.click(screen.getByRole('link', { name: 'Forgot password?' }))

    // The name typed on the sign-in page comes along.
    expect(await screen.findByRole('heading', { name: 'Forgot password' })).toBeInTheDocument()
    expect(screen.getByLabelText('User name or e-mail')).toHaveValue('asha')
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }))

    expect(await screen.findByRole('heading', { name: 'Choose a new password' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Send the code again in \d+ s/ })).toBeDisabled()
    await userEvent.type(screen.getByLabelText('Code from the e-mail'), '000000')
    await userEvent.type(screen.getByLabelText('New password'), 'brand-new-pass-7')
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'brand-new-pass-7')
    await userEvent.click(screen.getByRole('button', { name: 'Save new password' }))
    expect(await screen.findByText('The code is wrong or has expired. Ask for a new code.')).toBeInTheDocument()

    await userEvent.clear(screen.getByLabelText('Code from the e-mail'))
    await userEvent.type(screen.getByLabelText('Code from the e-mail'), '123456')
    await userEvent.click(screen.getByRole('button', { name: 'Save new password' }))

    expect(await screen.findByText('Your password is changed. Sign in with your new password.')).toBeInTheDocument()
    expect(screen.getByLabelText('User name')).toHaveValue('asha')
    await waitFor(() => {
      const call = fetch.mock.calls.findLast(([url]) => String(url).endsWith('/auth/reset-password'))
      expect(JSON.parse(String(call?.[1]?.body))).toEqual({ login: 'asha', code: '123456', newPassword: 'brand-new-pass-7' })
    })
    const asked = fetch.mock.calls.find(([url]) => String(url).endsWith('/auth/forgot-password'))
    expect(JSON.parse(String(asked?.[1]?.body))).toEqual({ login: 'asha' })
  })

  it('does not send when the two new passwords differ', async () => {
    const fetch = mockApi({ 'POST /api/v1/auth/forgot-password': noContent })
    renderApp('/forgot-password')
    await userEvent.type(await screen.findByLabelText('User name or e-mail'), 'asha@example.com')
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }))
    await userEvent.type(await screen.findByLabelText('Code from the e-mail'), '123456')
    await userEvent.type(screen.getByLabelText('New password'), 'brand-new-pass-7')
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'other-pass-8')
    await userEvent.click(screen.getByRole('button', { name: 'Save new password' }))
    expect(await screen.findByText('The passwords do not match.')).toBeInTheDocument()
    expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/auth/reset-password'))).toBe(false)
  })
})
