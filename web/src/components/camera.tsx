import { Camera, RefreshCw, SwitchCamera } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

type Facing = 'user' | 'environment'

/** Photos are made at most this many pixels on the long side, so they stay well under the 2 MB picture limit. */
const maxSide = 1600

/** Browsers give the camera only to secure pages (https or localhost); elsewhere the button is not shown. */
function cameraAvailable() {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && (typeof window === 'undefined' || window.isSecureContext !== false)
}

/**
 * "Take photo": opens the computer's or phone's camera, shows a live preview, and hands back the photo as a JPEG file
 * for the same upload as a chosen file. `facing` picks the camera to start with (front for people, back for products).
 */
export function TakePhotoButton({ disabled, facing = 'user', title = 'Take a photo', onPhoto }: {
  disabled?: boolean
  facing?: Facing
  title?: string
  onPhoto: (file: File) => void
}) {
  const [open, setOpen] = useState(false)
  if (!cameraAvailable()) return null
  return (
    <>
      <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => setOpen(true)}>
        <Camera aria-hidden /> Take photo
      </Button>
      {open && (
        <CameraDialog
          title={title}
          facing={facing}
          onClose={() => setOpen(false)}
          onPhoto={(file) => {
            setOpen(false)
            onPhoto(file)
          }}
        />
      )}
    </>
  )
}

function CameraDialog({ title, facing: startFacing, onClose, onPhoto }: { title: string; facing: Facing; onClose: () => void; onPhoto: (file: File) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [facing, setFacing] = useState<Facing>(startFacing)
  const [ready, setReady] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null)

  // The camera runs while the preview shows, and is switched off on close, after a photo, or on switching cameras.
  useEffect(() => {
    if (photo) return
    let stream: MediaStream | null = null
    let cancelled = false
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false })
      .then((s) => {
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop())
          return
        }
        stream = s
        setProblem(null)
        if (video.current) {
          video.current.srcObject = s
          void video.current.play().catch(() => undefined)
        }
      })
      .catch((error: unknown) => setProblem(cameraProblem(error)))
    return () => {
      cancelled = true
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [facing, photo])

  useEffect(() => () => {
    if (photo) URL.revokeObjectURL(photo.url)
  }, [photo])

  const take = () => {
    const v = video.current
    if (!v || !v.videoWidth) return
    const scale = Math.min(1, maxSide / Math.max(v.videoWidth, v.videoHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(v.videoWidth * scale)
    canvas.height = Math.round(v.videoHeight * scale)
    const context = canvas.getContext('2d')
    if (!context) return
    // The front camera preview is a mirror; the saved photo is mirrored the same way, so it looks like the preview.
    if (facing === 'user') {
      context.translate(canvas.width, 0)
      context.scale(-1, 1)
    }
    context.drawImage(v, 0, 0, canvas.width, canvas.height)
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setProblem('The photo could not be made. Please try again.')
          return
        }
        const file = new File([blob], `photo-${Date.now()}.jpg`, { type: 'image/jpeg' })
        setPhoto({ file, url: URL.createObjectURL(blob) })
      },
      'image/jpeg',
      0.88,
    )
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      description={photo ? 'Use this photo, or take it again.' : 'Look at the camera, then press Take photo.'}
      className="max-w-xl"
      footer={
        photo ? (
          <>
            <Button type="button" variant="outline" onClick={() => {
                setReady(false)
                setPhoto(null)
              }}>
              <RefreshCw aria-hidden /> Take again
            </Button>
            <Button type="button" onClick={() => onPhoto(photo.file)} data-autofocus="">
              Use photo
            </Button>
          </>
        ) : (
          <>
            <Button type="button" variant="outline" onClick={() => {
                setReady(false)
                setFacing((f) => (f === 'user' ? 'environment' : 'user'))
              }} disabled={!!problem && !ready}>
              <SwitchCamera aria-hidden /> Switch camera
            </Button>
            <Button type="button" onClick={take} disabled={!ready}>
              <Camera aria-hidden /> Take photo
            </Button>
          </>
        )
      }
    >
      {problem && <Alert variant="error">{problem}</Alert>}
      <div className="relative aspect-[4/3] w-full overflow-hidden rounded-lg bg-black">
        {photo ? (
          <img src={photo.url} alt="The photo you took" className="size-full object-contain" />
        ) : (
          <>
            <video
              ref={video}
              muted
              playsInline
              aria-label="Camera preview"
              onLoadedMetadata={() => setReady(true)}
              className={cn('size-full object-contain', facing === 'user' && '-scale-x-100')}
            />
            {!ready && !problem && <p className="absolute inset-0 flex items-center justify-center text-sm text-white/80">Starting the camera…</p>}
          </>
        )}
      </div>
    </Dialog>
  )
}

function cameraProblem(error: unknown): string {
  const name = error instanceof DOMException || error instanceof Error ? error.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'The camera is blocked. Allow the camera for this site (the camera sign in the address bar), then try again.'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No camera was found. Connect a camera, or use Change / Upload to pick a picture file.'
  if (name === 'NotReadableError') return 'The camera is busy in another app. Close that app, then try again.'
  return 'The camera could not start. Please try again, or pick a picture file instead.'
}
