import type { PictureView } from '@ims/shared'
import { useMutation } from '@tanstack/react-query'
import { ImageUp, Trash2, UserRound } from 'lucide-react'
import { type ReactNode, useRef, useState } from 'react'
import { TakePhotoButton } from '@/components/camera'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { api, errorMessage } from '@/lib/api'
import { initialsOf, logoMaxSide, pictureProblem, pictureTypes, shrinkPicture, usePicture } from '@/lib/pictures'
import { cn } from '@/lib/utils'

/** A round profile picture, or the person's initials when there is none. */
export function Avatar({ path, pictureId, name, className }: { path: string; pictureId: string | null | undefined; name: string | null | undefined; className?: string }) {
  const src = usePicture(path, pictureId)
  return (
    <span className={cn('flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary text-xs font-medium text-primary-foreground', className)} aria-hidden>
      {src ? <img src={src} alt="" className="size-full object-cover" /> : initialsOf(name) || <UserRound className="size-4" />}
    </span>
  )
}

/**
 * Shows a picture with Upload/Change and Remove (business logo, profile picture). The file is checked here and
 * again by the server; onChanged gets the new picture id (null after removing).
 */
export function PictureField({ label, hint, path, pictureId, uploadPath, canEdit, round, fallback, onChanged }: {
  label: string
  hint?: string
  /** Where the current picture is read from. */
  path: string
  pictureId: string | null | undefined
  /** PUT uploads, DELETE removes. */
  uploadPath: string
  canEdit: boolean
  round?: boolean
  fallback: ReactNode
  onChanged: (pictureId: string | null) => void
}) {
  const src = usePicture(path, pictureId)
  const input = useRef<HTMLInputElement>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const upload = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData()
      form.append('file', file)
      return api.upload<PictureView>('PUT', uploadPath, form)
    },
    onSuccess: (saved) => onChanged(saved.pictureId),
  })
  const remove = useMutation({ mutationFn: () => api.send<PictureView>('DELETE', uploadPath), onSuccess: () => onChanged(null) })
  const busy = upload.isPending || remove.isPending
  const send = async (chosen: File) => {
    // Made small first (logos and profile pictures show small), so a big photo from a phone still fits.
    const file = await shrinkPicture(chosen, logoMaxSide)
    const reason = pictureProblem(file)
    setProblem(reason)
    if (!reason) upload.mutate(file)
  }
  const error = problem ?? (upload.error ? errorMessage(upload.error) : remove.error ? errorMessage(remove.error) : null)

  return (
    <div className="flex flex-wrap items-center gap-4">
      <span className={cn('flex size-20 shrink-0 items-center justify-center overflow-hidden border bg-white', round ? 'rounded-full' : 'rounded-lg')}>
        {src ? <img src={src} alt={label} className={cn('size-full', round ? 'object-cover' : 'object-contain p-1')} /> : fallback}
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <div>
          <p className="text-sm font-medium">{label}</p>
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <input
              ref={input}
              type="file"
              accept={pictureTypes}
              className="hidden"
              aria-label={`Choose ${label.toLowerCase()}`}
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) void send(file)
              }}
            />
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => input.current?.click()}>
              <ImageUp aria-hidden /> {upload.isPending ? 'Uploading…' : pictureId ? 'Change' : 'Upload'}
            </Button>
            <TakePhotoButton disabled={busy} facing={round ? 'user' : 'environment'} title={round ? 'Take your photo' : `Take a photo for the ${label.toLowerCase()}`} onPhoto={send} />
            {pictureId && (
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => remove.mutate()}>
                <Trash2 aria-hidden /> Remove
              </Button>
            )}
          </div>
        )}
        {error && <Alert variant="error">{error}</Alert>}
      </div>
    </div>
  )
}
