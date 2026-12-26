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
