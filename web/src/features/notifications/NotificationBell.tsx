import type { NotificationItem } from '@ims/shared'
import { AlertTriangle, Bell, CheckCheck } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { notificationLink, timeAgo, useHasNotifications, useMarkRead, useNotifications, useUnreadCount } from './queries'

/** The header bell: unread count, and the latest notifications in a drop-down. Only for users who may see notifications. */
export function NotificationBell() {
  const enabled = useHasNotifications()
  const [open, setOpen] = useState(false)
  const unread = useUnreadCount(enabled)
  const latest = useNotifications({ pageSize: 8 }, enabled && open)
  const { one, all } = useMarkRead()
  const navigate = useNavigate()
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onClick = (event: MouseEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  if (!enabled) return null
  const count = unread.data?.count ?? 0
  const openItem = (n: NotificationItem) => {
    if (!n.readAt) one.mutate(n.id)
    setOpen(false)
    const to = notificationLink(n)
    if (to) navigate(to)
  }

  return (
    <div ref={box} className="relative">
      <Button
        variant="ghost"
        size="icon"
        aria-label={count > 0 ? `Notifications, ${count} unread` : 'Notifications'}
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((v) => !v)}
        className="relative"
      >
        <Bell />
        {count > 0 && (
          <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] leading-none font-semibold text-danger-foreground" aria-hidden>
            {count > 99 ? '99+' : count}
          </span>
        )}
      </Button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-lg border bg-card shadow-lg" role="region" aria-label="Latest notifications">
          <div className="flex items-center justify-between border-b px-3 py-2">
            <span className="font-heading text-sm font-semibold">Notifications</span>
            {count > 0 && (
              <Button variant="ghost" size="sm" onClick={() => all.mutate()} disabled={all.isPending}>
                <CheckCheck aria-hidden /> Mark all read
              </Button>
            )}
          </div>
          <ul className="max-h-96 overflow-y-auto">
            {latest.isPending && <li className="px-3 py-4 text-sm text-muted-foreground">Loading…</li>}
            {latest.data?.items.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted-foreground">Nothing yet. New bills and stock alerts show up here.</li>}
            {latest.data?.items.map((n) => (
              <li key={n.id}>
                <button
                  type="button"
                  onClick={() => openItem(n)}
                  className={cn('flex w-full gap-2 border-b px-3 py-2 text-left text-sm last:border-b-0 hover:bg-muted', !n.readAt && 'bg-accent/50')}
                >
                  {n.severity === 'info' ? (
                    <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-primary')} aria-hidden />
                  ) : (
                    <AlertTriangle className={cn('mt-0.5 size-4 shrink-0', n.severity === 'critical' ? 'text-danger' : 'text-warning')} aria-hidden />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className={cn('block truncate', !n.readAt && 'font-semibold')}>{n.title}</span>
                    <span className="line-clamp-2 block text-xs text-muted-foreground">{n.body}</span>
                    <span className="block text-xs text-muted-foreground">{timeAgo(n.createdAt)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <Link to="/notifications" onClick={() => setOpen(false)} className="block border-t px-3 py-2 text-center text-sm font-medium text-primary hover:bg-muted">
            See all notifications
          </Link>
        </div>
      )}
    </div>
  )
}
