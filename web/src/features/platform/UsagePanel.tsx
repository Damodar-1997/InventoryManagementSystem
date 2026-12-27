import { formatBytes, type TenantUsage } from '@ims/shared'
import { useQuery } from '@tanstack/react-query'
import { QueryState } from '@/components/common'
import { Card, CardContent } from '@/components/ui/card'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/format'

/** The Usage tab: how much a business uses the app. Counts only; its bills, customers and prices stay private. */
export function UsagePanel({ tenantId }: { tenantId: string }) {
  const usage = useQuery({
    queryKey: ['platform', 'tenants', tenantId, 'usage'],
    queryFn: () => api.getJson<TenantUsage>(`/api/v1/platform/tenants/${tenantId}/usage`),
  })
  return (
    <QueryState query={usage}>
      {(u) => (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">Only counts are shown. The business's bills, customers and prices stay private.</p>
          <Card>
            <CardContent className="pt-5">
              <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
                <Item label="Users" value={`${u.activeUsers} active of ${u.users}`} />
                <Item label="Branches" value={u.branches} />
                <Item label="Warehouses" value={u.warehouses} />
                <Item label="Products" value={`${u.activeProducts} active of ${u.products}`} />
                <Item label="Customers" value={u.customers} />
                <Item label="Bills" value={`${u.invoices.toLocaleString('en-IN')} (${u.invoicesLast30Days.toLocaleString('en-IN')} in the last 30 days)`} />
                <Item label="Phones in use" value={u.devices} />
                <Item label="Pictures and files" value={`${u.storedFiles} · ${formatBytes(u.storageBytes)}`} />
                <Item label="Features on" value={u.featuresOn} />
                <Item label="Last sign-in" value={formatDateTime(u.lastSignInAt)} />
                <Item label="Last activity" value={formatDateTime(u.lastActivityAt)} />
              </dl>
            </CardContent>
          </Card>
        </div>
      )}
    </QueryState>
  )
}

function Item({ label, value }: { label: string; value: string | number }) {
  return (
    <div>
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 font-medium tabular-nums">{typeof value === 'number' ? value.toLocaleString('en-IN') : value}</dd>
    </div>
  )
}
