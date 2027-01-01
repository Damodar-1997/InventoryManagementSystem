import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyStoredStyle, applyStoredTheme, setTheme } from '@/lib/theme'
import { json, meContext, mockApi, platformContext, renderApp, signIn } from '@/test/renderApp'

describe('My account: two-factor sign-in', () => {
  beforeEach(() => signIn())

  it('offers set-up when the business has the Two-Factor feature', async () => {
    mockApi({
      'GET /api/v1/me/context': () => json(meContext({ enabledFeatures: ['PRODUCTS', 'TWO_FACTOR'] })),
      'GET /api/v1/auth/sessions': () => json([]),
    })
    renderApp('/account')
    const toggle = await screen.findByRole('switch', { name: 'Two-factor sign-in' })
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    expect(screen.queryByRole('button', { name: 'Set up two-factor sign-in' })).not.toBeInTheDocument()
    await userEvent.click(toggle)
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
    expect(screen.getByRole('switch', { name: 'Two-factor sign-in' })).toBeDisabled()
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

  it('lets a business user switch it off with password and code; the options below hide', async () => {
    let on = true
    const fetch = mockApi({
      'GET /api/v1/me/context': () => json(meContext({ enabledFeatures: ['PRODUCTS', 'TWO_FACTOR'], user: { ...meContext().user, twoFactorEnabled: on, backupCodesLeft: on ? 5 : 0 } })),
      'GET /api/v1/auth/sessions': () => json([]),
      'POST /api/v1/auth/two-factor/disable': () => {
        on = false
        return new Response(null, { status: 204 })
      },
    })
    renderApp('/account')
    expect(await screen.findByRole('button', { name: 'Move to a new phone' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('switch', { name: 'Two-factor sign-in' }))
    expect(screen.queryByRole('button', { name: 'Move to a new phone' })).not.toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Your password'), 'my-password-1')
    await userEvent.type(screen.getByLabelText('Authenticator code'), '123456')
    await userEvent.click(screen.getByRole('button', { name: 'Turn off two-factor sign-in' }))

    expect(await screen.findByText('Two-factor sign-in is off.')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Two-factor sign-in' })).toHaveAttribute('aria-checked', 'false'))
    expect(screen.queryByText(/Backup codes/)).not.toBeInTheDocument()
    const sent = fetch.mock.calls.find(([url]) => String(url).endsWith('/two-factor/disable'))!
    expect(JSON.parse(String(sent[1]!.body))).toEqual({ password: 'my-password-1', code: '123456', backupCode: null })
  })

  it('lets the Super Admin switch it off too, with a stronger warning', async () => {
    let on = true
    mockApi({
      'GET /api/v1/me/context': () => {
        const base = platformContext([])
        return json({ ...base, user: { ...base.user, twoFactorEnabled: on, backupCodesLeft: on ? 10 : 0 } })
      },
      'GET /api/v1/auth/sessions': () => json([]),
      'POST /api/v1/auth/two-factor/disable': () => {
        on = false
        return new Response(null, { status: 204 })
      },
    })
    renderApp('/account')
    const toggle = await screen.findByRole('switch', { name: 'Two-factor sign-in' })
    expect(toggle).toBeEnabled()
    await userEvent.click(toggle)
    expect(screen.getByText(/Your account can open every business/)).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Your password'), 'my-password-1')
    await userEvent.type(screen.getByLabelText('Authenticator code'), '123456')
    await userEvent.click(screen.getByRole('button', { name: 'Turn off two-factor sign-in' }))
    expect(await screen.findByText('Two-factor sign-in is off.')).toBeInTheDocument()
  })

  const twoFactorOn = (backupCodesLeft: number) => json(meContext({ user: { ...meContext().user, twoFactorEnabled: true, backupCodesLeft } }))

  it('warns when there are no backup codes, then makes them after the password and shows them once', async () => {
    let left = 0
    const fetch = mockApi({
      'GET /api/v1/me/context': () => twoFactorOn(left),
      'GET /api/v1/auth/sessions': () => json([]),
      'POST /api/v1/auth/two-factor/backup-codes': () => {
        left = 10
        return json({ codes: ['AAAAA-22222', 'BBBBB-33333', 'CCCCC-44444', 'DDDDD-55555', 'EEEEE-66666', 'FFFFF-77777', 'GGGGG-88888', 'HHHHH-99999', 'JJJJJ-22222', 'KKKKK-33333'] })
      },
    })
    renderApp('/account')
    expect(await screen.findByText('You have no backup codes.', { exact: false })).toBeInTheDocument()
    expect(screen.getByText(/Make backup codes now/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Make backup codes' }))
    await userEvent.type(screen.getByLabelText('Your password'), 'my-password-1')
    await userEvent.click(screen.getByRole('button', { name: 'Make new backup codes' }))

    const list = await screen.findByRole('list', { name: 'Backup codes' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(10)
    const post = fetch.mock.calls.find(([url]) => String(url).endsWith('/two-factor/backup-codes'))!
    expect(JSON.parse(String(post[1]!.body))).toEqual({ password: 'my-password-1' })

    await userEvent.click(screen.getByRole('button', { name: 'I have saved them' }))
    expect(await screen.findByText('10 of 10 unused codes left.', { exact: false })).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Backup codes' })).not.toBeInTheDocument()
  })

  it('moves the authenticator to a new phone: password, new key, then a code from the new phone', async () => {
    const fetch = mockApi({
      'GET /api/v1/me/context': () => twoFactorOn(8),
      'GET /api/v1/auth/sessions': () => json([]),
      'POST /api/v1/auth/two-factor/move': () => json({ sharedKey: 'ABCDEFGHIJKLMNOP', authenticatorUri: 'otpauth://totp/x' }),
      'POST /api/v1/auth/two-factor/move/finish': () =>
        json({ accessToken: 'fresh', accessTokenExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: null, refreshTokenExpiresAt: null, requires: null, user: meContext().user }),
    })
    renderApp('/account')
    await userEvent.click(await screen.findByRole('button', { name: 'Move to a new phone' }))
    await userEvent.type(screen.getByLabelText('Your password'), 'my-password-1')
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))

    expect(await screen.findByLabelText('New setup key')).toHaveTextContent('ABCD EFGH IJKL MNOP')
    await userEvent.type(screen.getByLabelText('Code from the new phone'), '123 456')
    await userEvent.click(screen.getByRole('button', { name: 'Finish the move' }))

    expect(await screen.findByText(/Moved to the new phone/)).toBeInTheDocument()
    const finish = fetch.mock.calls.find(([url]) => String(url).endsWith('/two-factor/move/finish'))!
    expect(JSON.parse(String(finish[1]!.body))).toEqual({ code: '123456', clientType: 'web' })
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

describe('My account: taking a photo with the camera', () => {
  const stop = vi.fn()
  const camera = (getUserMedia: () => Promise<unknown>) => {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn(getUserMedia) } })
    return navigator.mediaDevices.getUserMedia as unknown as ReturnType<typeof vi.fn>
  }
  const handlers = (onPut: () => void) => ({
    'GET /api/v1/me/context': () => json(meContext()),
    'GET /api/v1/auth/sessions': () => json([]),
    'PUT /api/v1/me/photo': () => {
      onPut()
      return json({ pictureId: 'f-2' })
    },
  })

  beforeEach(() => {
    signIn()
    stop.mockReset()
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(640)
    vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(480)
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ translate: vi.fn(), scale: vi.fn(), drawImage: vi.fn() } as unknown as CanvasRenderingContext2D)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob(['jpeg'], { type: 'image/jpeg' })))
    URL.createObjectURL = vi.fn(() => 'blob:photo')
    URL.revokeObjectURL = vi.fn()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    Reflect.deleteProperty(navigator, 'mediaDevices')
  })

  it('takes a photo with the front camera, shows it, and uploads it like a chosen file', async () => {
    const getUserMedia = camera(async () => ({ getTracks: () => [{ stop }] }))
    const fetch = mockApi(handlers(() => undefined))
    renderApp('/account')

    await userEvent.click(await screen.findByRole('button', { name: 'Take photo' }))
    const dialog = await screen.findByRole('dialog', { name: 'Take your photo' })
    expect(getUserMedia).toHaveBeenCalledWith(expect.objectContaining({ video: expect.objectContaining({ facingMode: 'user' }), audio: false }))
    fireEvent.loadedMetadata(within(dialog).getByLabelText('Camera preview'))

    await userEvent.click(within(dialog).getByRole('button', { name: 'Take photo' }))
    expect(await within(dialog).findByRole('img', { name: 'The photo you took' })).toBeInTheDocument()
    // The camera is switched off once the photo is taken.
    expect(stop).toHaveBeenCalled()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Use photo' }))
    await waitFor(() => expect(fetch.mock.calls.some(([url, init]) => String(url).endsWith('/api/v1/me/photo') && init?.method === 'PUT')).toBe(true))
    const put = fetch.mock.calls.find(([url, init]) => String(url).endsWith('/api/v1/me/photo') && init?.method === 'PUT')!
    const photo = (put[1]!.body as FormData).get('file') as File
    expect(photo.type).toBe('image/jpeg')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('explains a blocked camera and switches nothing on', async () => {
    camera(async () => {
      throw new DOMException('denied', 'NotAllowedError')
    })
    mockApi(handlers(() => undefined))
    renderApp('/account')

    await userEvent.click(await screen.findByRole('button', { name: 'Take photo' }))
    expect(await screen.findByText(/The camera is blocked/)).toBeInTheDocument()
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Take photo' })).toBeDisabled()
  })

  it('has no camera button where the browser offers no camera', async () => {
    mockApi(handlers(() => undefined))
    renderApp('/account')
    await screen.findByRole('button', { name: 'Upload' })
    expect(screen.queryByRole('button', { name: 'Take photo' })).not.toBeInTheDocument()
  })
})

describe('My account: themes', () => {
  beforeEach(() => signIn())
  afterEach(() => setTheme('classic'))

  it('shows three themes, with three more under More options, and applies and remembers the one picked', async () => {
    mockApi({ 'GET /api/v1/me/context': () => json(meContext()), 'GET /api/v1/auth/sessions': () => json([]) })
    renderApp('/account')
    const picker = await screen.findByRole('radiogroup', { name: 'Theme' })
    const options = within(picker).getAllByRole('radio')
    expect(options.map((option) => option.textContent)).toEqual([
      expect.stringContaining('Classic Blue'),
      expect.stringContaining('Emerald'),
      expect.stringContaining('Midnight'),
    ])
    expect(within(picker).getByRole('radio', { name: /Classic Blue/ })).toHaveAttribute('aria-checked', 'true')

    await userEvent.click(within(picker).getByRole('radio', { name: /Midnight/ }))
    expect(document.documentElement).toHaveClass('dark')
    expect(localStorage.getItem('ims.theme')).toBe('midnight')
    expect(within(picker).getByRole('radio', { name: /Midnight/ })).toHaveAttribute('aria-checked', 'true')

    await userEvent.click(within(picker).getByRole('radio', { name: /Emerald/ }))
    expect(document.documentElement).not.toHaveClass('dark')
    expect(document.documentElement.dataset.theme).toBe('emerald')

    await userEvent.click(within(picker).getByRole('radio', { name: /Classic Blue/ }))
    expect(document.documentElement.dataset.theme).toBeUndefined()
    expect(localStorage.getItem('ims.theme')).toBe('classic')

    // The other three are behind More options, closed at first.
    const more = within(picker).getByRole('button', { name: /More options/ })
    expect(more).toHaveAttribute('aria-expanded', 'false')
    expect(within(picker).queryByRole('radio', { name: /Saffron/ })).not.toBeInTheDocument()
    await userEvent.click(more)
    expect(within(picker).getAllByRole('radio').map((option) => option.textContent)).toEqual([
      expect.stringContaining('Classic Blue'),
      expect.stringContaining('Emerald'),
      expect.stringContaining('Midnight'),
      expect.stringContaining('Saffron'),
      expect.stringContaining('Royal Purple'),
      expect.stringContaining('Graphite'),
    ])

    await userEvent.click(within(picker).getByRole('radio', { name: /Saffron/ }))
    expect(document.documentElement.dataset.theme).toBe('saffron')
    expect(document.documentElement).not.toHaveClass('dark')

    // Graphite is a dark theme: the dark class plus its own colours.
    await userEvent.click(within(picker).getByRole('radio', { name: /Graphite/ }))
    expect(document.documentElement).toHaveClass('dark')
    expect(document.documentElement.dataset.theme).toBe('graphite')
    expect(localStorage.getItem('ims.theme')).toBe('graphite')
  })

  it('opens More options by itself when the current theme is one of them', async () => {
    setTheme('purple')
    mockApi({ 'GET /api/v1/me/context': () => json(meContext()), 'GET /api/v1/auth/sessions': () => json([]) })
    renderApp('/account')
    const picker = await screen.findByRole('radiogroup', { name: 'Theme' })
    expect(within(picker).getByRole('button', { name: /More options/ })).toHaveAttribute('aria-expanded', 'true')
    expect(within(picker).getByRole('radio', { name: /Royal Purple/ })).toHaveAttribute('aria-checked', 'true')
  })

  it('puts the remembered theme back on start-up and ignores an unknown one', () => {
    localStorage.setItem('ims.theme', 'emerald')
    applyStoredTheme()
    expect(document.documentElement.dataset.theme).toBe('emerald')
    localStorage.setItem('ims.theme', 'neon-pink')
    applyStoredTheme()
    expect(document.documentElement.dataset.theme).toBeUndefined()
    expect(document.documentElement).not.toHaveClass('dark')
  })

  it('changes the style at once, remembers it, and puts it back on start-up', async () => {
    mockApi({ 'GET /api/v1/me/context': () => json(meContext()), 'GET /api/v1/auth/sessions': () => json([]) })
    renderApp('/account')
    const picker = await screen.findByRole('radiogroup', { name: 'Style' })
    expect(within(picker).getByRole('radio', { name: /Flat/ })).toHaveAttribute('aria-checked', 'true')

    await userEvent.click(within(picker).getByRole('radio', { name: /Liquid glass/ }))
    expect(document.documentElement.dataset.style).toBe('liquid')
    expect(localStorage.getItem('ims.style')).toBe('liquid')

    // Flat takes the attribute away again.
    await userEvent.click(within(picker).getByRole('radio', { name: /Flat/ }))
    expect(document.documentElement.dataset.style).toBeUndefined()

    localStorage.setItem('ims.style', 'bento')
    applyStoredStyle()
    expect(document.documentElement.dataset.style).toBe('bento')
    localStorage.setItem('ims.style', 'sparkly')
    applyStoredStyle()
    expect(document.documentElement.dataset.style).toBeUndefined()
  })
})
