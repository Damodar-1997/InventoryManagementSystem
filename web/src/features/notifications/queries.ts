import type { NotificationItem, NotificationSeverity, NotificationType, PagedResult, UnreadCount } from '@ims/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCan } from '@/lib/access'
import { api } from '@/lib/api'

export const notificationKeys = {
  all: ['notifications'] as const,
  unread: ['notifications', 'unread'] as const,
  list: (params: object) => ['notifications', 'list', params] as const,
  settings: ['notifications', 'settings'] as const,
  email: ['settings', 'email'] as const,
  whatsApp: ['settings', 'whatsapp'] as const,
}

/** Whether this user has a bell: the business has notifications and the user may see them. */
export function useHasNotifications() {
  const { can } = useCan()
  return can({ feature: 'NOTIFICATIONS', permission: 'notifications.view' })
}

/** The bell's count, checked every 30 seconds and when the window gets focus again. */
export function useUnreadCount(enabled: boolean) {
  return useQuery({
    queryKey: notificationKeys.unread,
    queryFn: () => api.getJson<UnreadCount>('/api/v1/notifications/unread-count'),
    enabled,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  })
}

export function useNotifications(params: { unread?: boolean; page?: number; pageSize?: number }, enabled = true) {
  const search = new URLSearchParams()
  if (params.unread) search.set('unread', 'true')
  search.set('page', String(params.page ?? 1))
  search.set('pageSize', String(params.pageSize ?? 20))
  return useQuery({
    queryKey: notificationKeys.list(params),
    queryFn: () => api.getJson<PagedResult<NotificationItem>>(`/api/v1/notifications?${search.toString()}`),
    enabled,
  })
}

export function useMarkRead() {
  const queryClient = useQueryClient()
  const refresh = () => void queryClient.invalidateQueries({ queryKey: notificationKeys.all })
  const one = useMutation({ mutationFn: (id: string) => api.send<NotificationItem>('POST', `/api/v1/notifications/${id}/read`), onSuccess: refresh })
  const all = useMutation({ mutationFn: () => api.send<UnreadCount>('POST', '/api/v1/notifications/read-all'), onSuccess: refresh })
  return { one, all }
}

/** Where a notification leads, when it is about something that has a page. */
export function notificationLink(n: Pick<NotificationItem, 'entityType' | 'entityId'>): string | null {
  if (!n.entityId) return null
  switch (n.entityType) {
    case 'sales_invoice':
      return `/sales/invoices/${n.entityId}`
    case 'sales_payment':
      return '/sales/payments'
    case 'product':
      return `/inventory/products/${n.entityId}`
    case 'sync_transaction':
      return '/sync'
    case 'user':
      return `/users/${n.entityId}`
    default:
      return null
  }
}

export const notificationTypeLabels: Record<NotificationType, string> = {
  new_bill: 'New bill',
  bill_cancelled: 'Bill cancelled',
  payment_received: 'Payment received',
  low_stock: 'Low stock',
  out_of_stock: 'Out of stock',
  daily_summary: 'Daily summary',
  stock_mismatch: 'Stock check',
  email_failed: 'E-mail not sent',
  whatsapp_failed: 'WhatsApp not sent',
  sync_conflict: 'Offline sync',
  password_help: 'Forgot password',
}

export const severityVariant: Record<NotificationSeverity, 'neutral' | 'warning' | 'danger'> = { info: 'neutral', warning: 'warning', critical: 'danger' }

/** "just now", "5 min ago", "3 h ago", else the date. */
export function timeAgo(iso: string, now = Date.now()): string {
  const minutes = Math.floor((now - new Date(iso).getTime()) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`
  return new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })
}
