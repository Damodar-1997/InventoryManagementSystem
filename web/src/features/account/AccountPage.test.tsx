import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyStoredTheme, setTheme } from '@/lib/theme'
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
})
