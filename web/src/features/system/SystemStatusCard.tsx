import { useQuery } from '@tanstack/react-query'
import { Database, RefreshCw, Server } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { api } from '@/lib/api'

/** Shows whether the API process and its database are reachable (GET /api/v1/system/info, /health/ready). */
export function SystemStatusCard() {
  const info = useQuery({ queryKey: ['system', 'info'], queryFn: ({ signal }) => api.getSystemInfo({ signal }), retry: false })
  const ready = useQuery({ queryKey: ['system', 'ready'], queryFn: ({ signal }) => api.getHealth('ready', { signal }), retry: false })

  const refresh = () => {
    void info.refetch()
    void ready.refetch()
  }

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between">
        <div className="space-y-1">
          <CardTitle>System status</CardTitle>
          <CardDescription>Connection from this browser to the API and database.</CardDescription>
        </div>
        <Button variant="outline" size="sm" onClick={refresh} aria-label="Refresh status">
          <RefreshCw aria-hidden /> Refresh
        </Button>
      </CardHeader>
      <CardContent>
        <dl className="divide-y text-sm">
          <div className="flex items-center justify-between py-2.5">
            <dt className="flex items-center gap-2 text-muted-foreground">
              <Server className="size-4" aria-hidden /> API
            </dt>
            <dd>
              {info.isPending ? (
                <Badge>Checking…</Badge>
              ) : info.isSuccess ? (
                <Badge variant="success" title={info.data.version}>
                  {/* Drop build metadata (+commit hash) from the display; it stays in the tooltip. */}
                  Connected · v{info.data.version.split('+')[0]}
                </Badge>
              ) : (
                <Badge variant="danger">Not reachable</Badge>
              )}
            </dd>
          </div>
          <div className="flex items-center justify-between py-2.5">
            <dt className="flex items-center gap-2 text-muted-foreground">
              <Database className="size-4" aria-hidden /> Database
            </dt>
            <dd>
              {ready.isPending ? (
                <Badge>Checking…</Badge>
              ) : ready.data === 'Healthy' || ready.data === 'Degraded' ? (
                <Badge variant="success">Ready</Badge>
              ) : (
                <Badge variant="danger">Not ready</Badge>
              )}
            </dd>
          </div>
        </dl>
      </CardContent>
    </Card>
  )
}
