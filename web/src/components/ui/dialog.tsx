import { X } from 'lucide-react'
import { type ReactNode, useEffect, useId, useRef } from 'react'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { Button } from './button'

export interface DialogProps {
  open: boolean
  onClose: () => void
  title: string
  description?: ReactNode
  children?: ReactNode
  footer?: ReactNode
  className?: string
}

/**
 * A modal dialog (WAI-ARIA dialog pattern): focus moves into it, Tab stays inside, Escape closes, and focus returns to
 * the element that opened it.
 */
export function Dialog({ open, onClose, title, description, children, footer, className }: DialogProps) {
  const t = useT()
  const panel = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const descriptionId = useId()
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })

  useEffect(() => {
    if (!open) return
    const node = panel.current
    // An element inside with autoFocus has already taken focus: keep it there (e.g. the "(Enter)" button).
    const focusedInside = node?.contains(document.activeElement) ?? false
    const opener = focusedInside ? null : (document.activeElement as HTMLElement | null)
    const focusable = () =>
      Array.from(node?.querySelectorAll<HTMLElement>('input, select, textarea, button, a[href], [tabindex]:not([tabindex="-1"])') ?? []).filter(
        (element) => !element.hasAttribute('disabled'),
      )
    // data-autofocus marks the element to start on where autoFocus does not apply (links).
    const preferred = node?.querySelector<HTMLElement>('[data-autofocus]')
    const first = focusable().find((element) => element.dataset.dialogClose === undefined)
    if (!focusedInside) (preferred ?? first ?? node)?.focus()

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onCloseRef.current()
      } else if (event.key === 'Tab') {
        const items = focusable()
        if (items.length === 0) return
        const firstItem = items[0]!
        const lastItem = items[items.length - 1]!
        if (event.shiftKey && document.activeElement === firstItem) {
          event.preventDefault()
          lastItem.focus()
        } else if (!event.shiftKey && document.activeElement === lastItem) {
          event.preventDefault()
          firstItem.focus()
        }
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      opener?.focus?.()
    }
  }, [open])

  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 sm:items-center">
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={cn('w-full max-w-lg rounded-lg border bg-card shadow-lg outline-none', className)}
      >
        <div className="flex items-start gap-3 border-b p-4">
          <div className="flex-1 space-y-1">
            <h2 id={titleId} className="text-base font-semibold">
              {title}
            </h2>
            {description && (
              <div id={descriptionId} className="text-sm text-muted-foreground">
                {description}
              </div>
            )}
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label={t('Close')} data-dialog-close="">
            <X />
          </Button>
        </div>
        {children && <div className="space-y-4 p-4">{children}</div>}
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t p-4">{footer}</div>}
      </div>
    </div>
  )
}
