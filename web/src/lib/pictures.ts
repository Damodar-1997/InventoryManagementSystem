import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

/** Pictures the server accepts: JPEG, PNG or WebP, up to 2 MB. */
export const pictureTypes = 'image/jpeg,image/png,image/webp'
export const maxPictureBytes = 2 * 1024 * 1024

/** A reason the file cannot be uploaded, checked before sending it (the server checks again). */
export function pictureProblem(file: File): string | null {
  if (!pictureTypes.split(',').includes(file.type)) return 'Choose a JPEG, PNG or WebP picture.'
  if (file.size > maxPictureBytes) return 'The picture is larger than 2 MB.'
  return null
}

/**
 * Pictures are made smaller in the browser before they are uploaded, so they take little room on the server and load
 * fast, without looking worse (design 10 §4.9): at most `maxSide` px on the longest side, saved as WebP at quality 0.85
 * (PNG or JPEG where the browser cannot make WebP). A picture already that small is sent as it is, and the smaller one
 * is always kept, so nothing ever gets bigger or loses quality for nothing.
 */
export const pictureMaxSide = 1280
/** Logos and profile pictures: shown small, printed small on bills. */
export const logoMaxSide = 800
const keepAsIsBytes = 200 * 1024

export async function shrinkPicture(file: File, maxSide = pictureMaxSide): Promise<File> {
  if (!pictureTypes.split(',').includes(file.type) || typeof createImageBitmap !== 'function') return file
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
    if (scale === 1 && file.size <= keepAsIsBytes) {
      bitmap.close()
      return file
    }
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    if (!context) {
      bitmap.close()
      return file
    }
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    let blob = await canvasBlob(canvas, 'image/webp', 0.85)
    // A browser that cannot make WebP gives a PNG instead: keep the see-through parts of a PNG, else use JPEG.
    if (blob?.type !== 'image/webp') blob = file.type === 'image/png' ? await canvasBlob(canvas, 'image/png') : await canvasBlob(canvas, 'image/jpeg', 0.88)
    if (!blob || blob.size >= file.size) return file
    const extension = blob.type === 'image/webp' ? '.webp' : blob.type === 'image/png' ? '.png' : '.jpg'
    return new File([blob], `${file.name.replace(/\.[^.]+$/, '') || 'picture'}${extension}`, { type: blob.type })
  } catch {
    return file
  }
}

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality))
}

/**
 * A picture the server sends only to signed-in users (logo, profile picture), as a data URL for <img>. It is
 * fetched once per picture id: a new picture has a new id, so it is fetched again.
 */
export function usePicture(path: string, pictureId: string | null | undefined): string | undefined {
  const picture = useQuery({
    queryKey: ['picture', path, pictureId] as const,
    queryFn: async () => blobToDataUrl(await api.getBlob(path)),
    enabled: !!pictureId,
    staleTime: Infinity,
    gcTime: 60 * 60_000,
    retry: false,
  })
  return pictureId ? picture.data : undefined
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error ?? new Error('The picture could not be read.'))
    reader.readAsDataURL(blob)
  })
}

/** First letters of the first two words: "Ravi Kumar" → "RK". */
export function initialsOf(name: string | null | undefined): string {
  return (name ?? '')
    .split(/\s+/)
    .filter((word) => /\p{L}/u.test(word))
    .slice(0, 2)
    .map((word) => word[0]!.toUpperCase())
    .join('')
}
