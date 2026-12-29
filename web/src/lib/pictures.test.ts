import { afterEach, describe, expect, it, vi } from 'vitest'
import { shrinkPicture } from './pictures'

/** A browser that can read a picture of the given size and makes a picture of `madeBytes` bytes and `madeType`. */
function fakeBrowser(width: number, height: number, madeBytes: number, madeType = 'image/webp') {
  const close = vi.fn()
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width, height, close })))
  const drawn: { width: number; height: number }[] = []
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return { drawImage: () => drawn.push({ width: this.width, height: this.height }) } as unknown as CanvasRenderingContext2D
  } as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob([new Uint8Array(madeBytes)], { type: madeType })))
  return { close, drawn }
}

const picture = (bytes: number, type = 'image/jpeg', name = 'photo.jpg') => new File([new Uint8Array(bytes)], name, { type })

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('shrinkPicture', () => {
  it('makes a big photo smaller, as WebP, at most 1280 px', async () => {
    const { drawn, close } = fakeBrowser(4000, 3000, 150_000)
    const made = await shrinkPicture(picture(3_000_000))
    expect(made.type).toBe('image/webp')
    expect(made.name).toBe('photo.webp')
    expect(made.size).toBe(150_000)
    expect(drawn).toEqual([{ width: 1280, height: 960 }])
    expect(close).toHaveBeenCalled()
  })

  it('sends a small picture as it is', async () => {
    const { drawn } = fakeBrowser(600, 600, 10_000)
    const file = picture(50_000)
    expect(await shrinkPicture(file)).toBe(file)
    expect(drawn).toEqual([])
  })

  it('keeps the original when the new one is not smaller', async () => {
    fakeBrowser(2000, 2000, 900_000)
    const file = picture(800_000)
    expect(await shrinkPicture(file)).toBe(file)
  })

  it('keeps a PNG a PNG where the browser cannot make WebP', async () => {
    fakeBrowser(3000, 1000, 200_000, 'image/png')
    const made = await shrinkPicture(picture(1_500_000, 'image/png', 'logo.png'), 800)
    expect(made.type).toBe('image/png')
    expect(made.name).toBe('logo.png')
  })

  it('sends the file as it is when the browser cannot read pictures', async () => {
    vi.stubGlobal('createImageBitmap', undefined)
    const file = picture(3_000_000)
    expect(await shrinkPicture(file)).toBe(file)
  })
})
