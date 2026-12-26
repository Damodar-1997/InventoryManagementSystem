import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { SystemStatusCard } from '@/features/system/SystemStatusCard'
import { useMeContext } from '@/lib/access'

export function DashboardPage() {
  const { data: me } = useMeContext()
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
        <p className="text-sm text-muted-foreground">
          {me?.tenant ? `Welcome, ${me.user.fullName}.` : 'Welcome.'} Business cards (sales, stock value, dues) arrive with their modules.
        </p>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <SystemStatusCard />
        <Card>
          <CardHeader>
            <CardTitle>Next up: Phase 2</CardTitle>
            <CardDescription>Products and catalogue</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
              <li>Products, categories, units and tax rates</li>
              <li>Barcodes and label printing</li>
              <li>Bulk import from a spreadsheet</li>
            </ul>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
