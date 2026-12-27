import { formatBytes, type SystemStatus } from '@ims/shared'
import { useQuery } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { PageHeader, QueryState } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/format'

/** Is the server healthy: database, messages waiting to go out, stored pictures. */
export function SystemPage() {
  const status = useQuery({ queryKey: ['platform', 'system'], queryFn: () => api.getJson<SystemStatus>('/api/v1/platform/system') })
  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader
        title="System"
        description="How the server is doing."
        actions={
          <Button variant="outline" onClick={() => void status.refetch()} disabled={status.isFetching}>
            <RefreshCw aria-hidden /> Check again
          </Button>
        }
      />
      <QueryState query={status}>
        {(s) => {
          const failed = s.messages.emailsFailedLast7Days + s.messages.whatsAppFailedLast7Days
          return (
            <>
              {!s.database.ok && <Alert variant="error">{s.database.problem ?? 'The database has a problem.'}</Alert>}
              {failed > 0 && (
                <Alert>
                  {failed} {failed === 1 ? 'message' : 'messages'} could not be sent in the last 7 days. The business can see why on its Notifications page and check its
                  e-mail or WhatsApp settings.
                </Alert>
              )}
              <div className="grid gap-4 md:grid-cols-2">
                <Section title="Server">
                  <Row label="App version" value={s.appVersion} />
                  <Row label="Running as" value={s.environment} />
                  <Row label="Started" value={formatDateTime(s.startedAt)} />
                  <Row label="Server time" value={formatDateTime(s.serverTime)} />
                </Section>
                <Section title="Database">
                  <Row label="Status" value={s.database.ok ? <Badge variant="success">Working</Badge> : <Badge variant="danger">Not answering</Badge>} />
                  <Row label="PostgreSQL version" value={s.database.version ?? '—'} />
                  <Row label="Size" value={formatBytes(s.database.sizeBytes)} />
                </Section>
                <Section title="Messages (all businesses)">
                  <Row label="E-mails waiting to go" value={s.messages.emailsWaiting} />
                  <Row label="E-mails not sent (last 7 days)" value={s.messages.emailsFailedLast7Days} />
                  <Row label="WhatsApp waiting to go" value={s.messages.whatsAppWaiting} />
                  <Row label="WhatsApp not sent (last 7 days)" value={s.messages.whatsAppFailedLast7Days} />
                  <Row
                    label="Platform mailbox"
                    value={s.platformEmailConfigured ? <Badge variant="success">Set up</Badge> : <Badge variant="warning">Not set up</Badge>}
                    hint="Used only to send your own password-reset codes."
                  />
                </Section>
                <Section title="Pictures and files (all businesses)">
                  <Row label="Files" value={s.storedFiles} />
                  <Row label="Space used" value={formatBytes(s.storageBytes)} />
                </Section>
              </div>
            </>
          )
        }}
      </QueryState>
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="divide-y divide-border">{children}</dl>
      </CardContent>
    </Card>
  )
}

function Row({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2 text-sm">
      <dt>
        {label}
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </dt>
      <dd className="text-right font-medium tabular-nums">{typeof value === 'number' ? value.toLocaleString('en-IN') : value}</dd>
    </div>
  )
}
