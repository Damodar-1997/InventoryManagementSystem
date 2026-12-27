import { PageHeader, QueryState } from '@/components/common'
import { Badge } from '@/components/ui/badge'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { useFeatureCatalog, usePlans } from './queries'

/** Every feature the app has, what it needs, and which plans include it. Read-only: features come with the app. */
export function FeatureCatalogPage() {
  const catalog = useFeatureCatalog()
  const plans = usePlans()
  const nameOf = (code: string) => catalog.data?.find((f) => f.code === code)?.name ?? code

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader
        title="Features"
        description="Every feature of the app. Switch them on or off for one business on its Features tab, or give it a plan."
      />
      <QueryState query={catalog}>
        {(features) => (
          <Table>
            <THead>
              <tr>
                <TH>Feature</TH>
                <TH>Area</TH>
                <TH>Needs</TH>
                <TH>In plans</TH>
              </tr>
            </THead>
            <TBody>
              {features.map((f) => (
                <TR key={f.code}>
                  <TD>
                    <div className="flex flex-wrap items-center gap-2 font-medium">
                      {f.name}
                      {f.isCore && <Badge>Always on</Badge>}
                    </div>
                    <div className="font-mono text-xs text-muted-foreground">{f.code}</div>
                    {f.description && <p className="mt-0.5 text-xs text-muted-foreground">{f.description}</p>}
                  </TD>
                  <TD>{f.module}</TD>
                  <TD className="text-sm">{f.requiresAll.length === 0 ? '—' : f.requiresAll.map((group) => group.map(nameOf).join(' or ')).join(' and ')}</TD>
                  <TD className="text-sm">
                    {(plans.data ?? [])
                      .filter((p) => p.features.includes(f.code))
                      .map((p) => p.name)
                      .join(', ') || '—'}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </QueryState>
    </div>
  )
}
