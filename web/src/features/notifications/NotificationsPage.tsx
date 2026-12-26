import { CheckCheck } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { EmptyState, PageHeader, Pagination, QueryState } from '@/components/common'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { useCan } from '@/lib/access'
import { formatDateTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import { notificationLink, notificationTypeLabels, severityVariant, useMarkRead, useNotifications } from './queries'

/** All of the user's notifications, newest first, with an unread filter. */
export function NotificationsPage() {
  const { has } = useCan()
  const [unread, setUnread] = useState(false)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const list = useNotifications({ unread, page, pageSize })
  const { one, all } = useMarkRead()
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PageHeader
        title="Notifications"
        description="New bills, payments, stock alerts and the daily summary for the branches you work in."
        actions={
          <>
            {has('notifications.settings.manage') && (
              <Link to="/settings#notifications" className="text-sm text-primary hover:underline">
                Choose what is sent
              </Link>
            )}
            <Button variant="outline" onClick={() => all.mutate()} disabled={all.isPending}>
              <CheckCheck aria-hidden /> Mark all read
            </Button>
          </>
        }
      />
      <div className="flex gap-2" role="group" aria-label="Show">
        <Button variant={unread ? 'outline' : 'default'} size="sm" aria-pressed={!unread} onClick={() => (setUnread(false), setPage(1))}>
          All
        </Button>
        <Button variant={unread ? 'default' : 'outline'} size="sm" aria-pressed={unread} onClick={() => (setUnread(true), setPage(1))}>
          Unread
        </Button>
      </div>
      <QueryState query={list}>
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState>{unread ? 'No unread notifications.' : 'No notifications yet.'}</EmptyState>
          ) : (
            <>
              <Card>
                <CardContent className="p-0">
                  <ul>
                    {data.items.map((n) => {
                      const to = notificationLink(n)
                      return (
                        <li key={n.id} className={cn('flex flex-wrap items-start gap-3 border-b px-4 py-3 last:border-b-0', !n.readAt && 'bg-accent/40')}>
                          <Badge variant={severityVariant[n.severity]}>{notificationTypeLabels[n.type] ?? n.type}</Badge>
                          <div className="min-w-0 flex-1 text-sm">
                            <p className={cn(!n.readAt && 'font-semibold')}>
                              {to ? (
                                <Link to={to} className="hover:underline" onClick={() => !n.readAt && one.mutate(n.id)}>
                                  {n.title}
                                </Link>
                              ) : (
                                n.title
                              )}
                            </p>
                            <p className="text-muted-foreground">{n.body}</p>
                            <p className="text-xs text-muted-foreground">{formatDateTime(n.createdAt)}</p>
                          </div>
                          {!n.readAt && (
                            <Button variant="ghost" size="sm" onClick={() => one.mutate(n.id)} disabled={one.isPending}>
                              Mark read
                            </Button>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                </CardContent>
              </Card>
              <Pagination page={data.page} pageSize={data.pageSize} totalCount={data.totalCount} onPageChange={setPage} onPageSizeChange={(size) => (setPageSize(size), setPage(1))} />
            </>
          )
        }
      </QueryState>
    </div>
  )
}
