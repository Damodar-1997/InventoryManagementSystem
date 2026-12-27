import type { PlatformDashboard, TenantSummary } from '@ims/shared'
import { useQuery } from '@tanstack/react-query'
import { Building, CircleCheck, CirclePause, Clock, type LucideIcon, Plus, Sparkles, UserCheck, Users } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { EmptyState, PageHeader, QueryState } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { buttonVariants } from '@/components/ui/button-variants'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { useCan, useMeContext } from '@/lib/access'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import { TenantStatusBadge } from './TenantsPage'

/**
 * The Super Admin's home page: how many businesses and users the platform has, and who is waiting for approval.
 * Counts only: a business's own records (bills, customers, prices) are never shown here.
 */
export function PlatformDashboardPage() {
  const { has } = useCan()
  const { data: me } = useMeContext()
  const noBackupCodes = !!me?.user.twoFactorEnabled && (me.user.backupCodesLeft ?? 0) === 0
  const twoFactorOff = !!me && !me.user.twoFactorEnabled
  const dashboard = useQuery({ queryKey: ['platform', 'dashboard'], queryFn: () => api.getJson<PlatformDashboard>('/api/v1/platform/dashboard') })
  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader
        title="Platform dashboard"
        description="All businesses on the app at a glance."
        actions={
          <>
            {has('platform.plans.manage') && (
              <Link to="/platform/plans?new=1" className={buttonVariants({ variant: 'outline' })}>
                <Plus aria-hidden /> New plan
              </Link>
            )}
            {has('platform.tenants.manage') && (
              <Link to="/platform/tenants?new=1" className={buttonVariants()}>
                <Plus aria-hidden /> New business
              </Link>
            )}
          </>
        }
      />
      {twoFactorOff && (
        <Alert>
          Two-factor sign-in is off for your account. Anyone who learns your password can open every business.{' '}
          <Link to="/account" className="font-medium underline">
            Turn it on in My account
          </Link>
          .
        </Alert>
      )}
      {noBackupCodes && (
        <Alert variant="error">
          You have no backup codes. If your authenticator phone is lost, you cannot sign in.{' '}
          <Link to="/account" className="font-medium underline">
            Make backup codes on My account
          </Link>
          .
        </Alert>
      )}
      <QueryState query={dashboard}>{(data) => <Board data={data} />}</QueryState>
    </div>
  )
}

function Board({ data }: { data: PlatformDashboard }) {
  const b = data.businesses
  const u = data.users
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Figure icon={Building} label="Businesses" value={b.total} detail={`${b.newLast30Days} new in the last 30 days`} to="/platform/tenants" />
        <Figure icon={Clock} label="Waiting for approval" value={b.pending} tone={b.pending > 0 ? 'warning' : undefined} to="/platform/tenants?status=pending" />
        <Figure icon={CircleCheck} label="Active" value={b.active} tone="success" to="/platform/tenants?status=active" />
        <Figure icon={CirclePause} label="Suspended" value={b.suspended} tone={b.suspended > 0 ? 'danger' : undefined} detail={`${b.deactivated} closed`} to="/platform/tenants?status=suspended" />
        <Figure icon={Users} label="Business users" value={u.total} detail={`${u.active} active`} />
        <Figure icon={UserCheck} label="Signed in today" value={u.signedInToday} detail={`${u.signedInLast7Days} in the last 7 days`} />
        <Figure icon={Sparkles} label="Plans" value={data.plans.filter((p) => p.planCode).length} to="/platform/plans" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Waiting for approval</CardTitle>
          </CardHeader>
          <CardContent>
            {data.waiting.length === 0 ? <EmptyState>No business is waiting.</EmptyState> : <TenantTable rows={data.waiting} when="Signed up" />}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Newest businesses</CardTitle>
          </CardHeader>
          <CardContent>
            {data.newest.length === 0 ? <EmptyState>No business yet.</EmptyState> : <TenantTable rows={data.newest} when="Created" />}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Businesses on each plan</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <THead>
              <tr>
                <TH>Plan</TH>
                <TH className="text-right">Businesses</TH>
              </tr>
            </THead>
            <TBody>
              {data.plans.map((p) => (
                <TR key={p.planCode ?? 'none'}>
                  <TD>{p.planCode ? `${p.planName} (${p.planCode})` : 'No plan'}</TD>
                  <TD className="text-right tabular-nums">{p.tenants}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </CardContent>
      </Card>
    </>
  )
}

const tones = { success: 'text-success', warning: 'text-warning', danger: 'text-danger' } as const

function Figure({ icon: Icon, label, value, detail, tone, to }: { icon: LucideIcon; label: string; value: number; detail?: string; tone?: keyof typeof tones; to?: string }) {
  const body: ReactNode = (
    <Card className={cn('h-full p-4', to && 'transition-colors hover:bg-accent')}>
      <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
        {label}
        <Icon className={cn('size-5', tone ? tones[tone] : 'text-primary')} aria-hidden />
      </div>
      <p className={cn('mt-2 font-heading text-3xl font-bold tabular-nums', tone && tones[tone])}>{value.toLocaleString('en-IN')}</p>
      {detail && <p className="mt-1 text-xs text-muted-foreground">{detail}</p>}
    </Card>
  )
  return to ? (
    <Link to={to} aria-label={`${label}: ${value}`}>
      {body}
    </Link>
  ) : (
    body
  )
}

function TenantTable({ rows, when }: { rows: TenantSummary[]; when: string }) {
  return (
    <Table>
      <THead>
        <tr>
          <TH>Business</TH>
          <TH>Status</TH>
          <TH>{when}</TH>
        </tr>
      </THead>
      <TBody>
        {rows.map((t) => (
          <TR key={t.id}>
            <TD>
              <Link to={`/platform/tenants/${t.id}`} className="font-medium text-primary hover:underline">
                {t.displayName}
              </Link>
              <div className="font-mono text-xs text-muted-foreground">{t.code}</div>
            </TD>
            <TD>
              <TenantStatusBadge status={t.status} />
            </TD>
            <TD className="whitespace-nowrap">{formatDateTime(t.createdAt)}</TD>
          </TR>
        ))}
      </TBody>
    </Table>
  )
}
