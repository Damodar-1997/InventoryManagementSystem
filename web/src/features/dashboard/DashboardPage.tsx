import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { SystemStatusCard } from '@/features/system/SystemStatusCard'

export function DashboardPage() {
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
        <p className="text-sm text-muted-foreground">
          Phase 0 shell. Business cards (sales, stock value, dues) arrive with their modules.
        </p>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <SystemStatusCard />
        <Card>
          <CardHeader>
            <CardTitle>Next up: Phase 1</CardTitle>
            <CardDescription>Foundation</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
              <li>Sign-in, sessions and password reset</li>
              <li>Tenants, roles and permissions</li>
              <li>Super Admin feature management per tenant</li>
              <li>Users, business settings and audit log</li>
            </ul>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
