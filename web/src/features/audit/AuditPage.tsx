import { PageHeader } from '@/components/common'
import { AuditLogView } from './AuditLogView'

export function AuditPage() {
  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader title="Audit Logs" description="Who changed what, and when. Entries cannot be edited or deleted." />
      <AuditLogView endpoint="/api/v1/audit-logs" />
    </div>
  )
}

export function PlatformAuditPage() {
  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader title="Platform audit" description="Actions by platform administrators, across all businesses." />
      <AuditLogView endpoint="/api/v1/platform/audit-logs" showTenant />
    </div>
  )
}
