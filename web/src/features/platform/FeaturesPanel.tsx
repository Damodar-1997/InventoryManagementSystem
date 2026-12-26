import type { FeatureChangeRequest, FeatureChangeResult, FeatureHistoryItem, PagedResult, PlanView, TenantFeature, TenantFeatures } from '@ims/shared'
import { ApiError } from '@ims/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { EmptyState, Pagination, QueryState } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { Field, Select, Textarea } from '@/components/ui/form'
import { text } from '@/lib/formData'
import { Switch } from '@/components/ui/switch'
import { useCan } from '@/lib/access'
import { api, errorMessage } from '@/lib/api'
import { formatDateTime } from '@/lib/format'

type Names = Map<string, string>

/** "A and (B or C)" from AND-of-OR groups. */
function describeGroups(groups: string[][], names: Names): string {
  return groups
    .map((group) => {
      const labels = group.map((code) => names.get(code) ?? code)
      return labels.length > 1 ? `(${labels.join(' or ')})` : (labels[0] ?? '')
    })
    .join(' and ')
}

function FeatureStatus({ feature, names }: { feature: TenantFeature; names: Names }) {
  if (feature.isCore) return <Badge variant="info">Core · always on</Badge>
  if (!feature.isSwitchedOn) return <Badge>Off</Badge>
  if (!feature.isEffective) return <Badge variant="warning">On · waiting for {describeGroups(feature.unmetGroups, names)}</Badge>
  return <Badge variant="success">On</Badge>
}

interface PendingChange {
  feature: TenantFeature
  enable: boolean
}

/**
 * Super Admin feature management for one business (docs/design/02 §4). The server applies the dependency rules and
 * records every change in the history; switching a feature off hides it but never deletes its data.
 */
export function FeaturesPanel({ tenantId }: { tenantId: string }) {
  const { has } = useCan()
  const canManage = has('platform.features.manage')
  const [pending, setPending] = useState<PendingChange | null>(null)
  const [lastResult, setLastResult] = useState<FeatureChangeResult | null>(null)
  const features = useQuery({
    queryKey: ['platform', 'tenants', tenantId, 'features'],
    queryFn: () => api.getJson<TenantFeatures>(`/api/v1/platform/tenants/${tenantId}/features`),
  })

  const names: Names = new Map((features.data?.features ?? []).map((f) => [f.code, f.name]))
  const modules = new Map<string, TenantFeature[]>()
  for (const feature of features.data?.features ?? []) modules.set(feature.module, [...(modules.get(feature.module) ?? []), feature])

  return (
    <div className="space-y-4">
      {lastResult && (
        <Alert variant="success">
          {lastResult.changes.length === 0
            ? 'Nothing changed.'
            : `Saved: ${lastResult.changes.map((c) => `${names.get(c.code) ?? c.code} ${c.enabled ? 'on' : 'off'}`).join(', ')}.`}{' '}
          Signed-in users of this business see the change within about a minute.
        </Alert>
      )}
      {canManage && features.data && <PlanCard tenantId={tenantId} onApplied={setLastResult} />}
      <QueryState query={features}>
        {() => (
          <div className="space-y-4">
            {[...modules.entries()].map(([module, items]) => (
              <Card key={module}>
                <CardHeader>
                  <CardTitle>{module}</CardTitle>
                </CardHeader>
                <CardContent className="p-0">
                  <ul className="divide-y border-t">
                    {items.map((feature) => (
                      <li key={feature.code} className="flex flex-wrap items-start gap-3 px-5 py-3">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{feature.name}</span>
                            <span className="font-mono text-xs text-muted-foreground">{feature.code}</span>
                            <FeatureStatus feature={feature} names={names} />
                          </div>
                          {feature.description && <p className="text-sm text-muted-foreground">{feature.description}</p>}
                          {feature.requiresAll.length > 0 && (
                            <p className="text-xs text-muted-foreground">Needs: {describeGroups(feature.requiresAll, names)}</p>
                          )}
                          {feature.enabledDependents.length > 0 && (
                            <p className="text-xs text-muted-foreground">Used by: {feature.enabledDependents.map((code) => names.get(code) ?? code).join(', ')}</p>
                          )}
                          {feature.modifiedAt && <p className="text-xs text-muted-foreground">Last changed {formatDateTime(feature.modifiedAt)}</p>}
                        </div>
                        <Switch
                          checked={feature.isCore || feature.isSwitchedOn}
                          disabled={feature.isCore || !canManage}
                          aria-label={`${feature.name} ${feature.isSwitchedOn ? 'on' : 'off'}`}
                          onCheckedChange={(enable) => {
                            setLastResult(null)
                            setPending({ feature, enable })
                          }}
                        />
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </QueryState>
      <FeatureHistory tenantId={tenantId} names={names} />
      {pending && (
        <ChangeFeatureDialog
          tenantId={tenantId}
          change={pending}
          names={names}
          onClose={() => setPending(null)}
          onDone={(result) => {
            setPending(null)
            setLastResult(result)
          }}
        />
      )}
    </div>
  )
}

function useInvalidateFeatures(tenantId: string) {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: ['platform', 'tenants', tenantId, 'features'] })
    void queryClient.invalidateQueries({ queryKey: ['platform', 'tenants', tenantId, 'feature-history'] })
    void queryClient.invalidateQueries({ queryKey: ['platform', 'tenants', tenantId, 'detail'] })
  }
}

function ChangeFeatureDialog({
  tenantId,
  change,
  names,
  onClose,
  onDone,
}: {
  tenantId: string
  change: PendingChange
  names: Names
  onClose: () => void
  onDone: (result: FeatureChangeResult) => void
}) {
  const invalidate = useInvalidateFeatures(tenantId)
  const [remarks, setRemarks] = useState('')
  const save = useMutation({
    mutationFn: (body: FeatureChangeRequest) =>
      api.send<FeatureChangeResult>('PUT', `/api/v1/platform/tenants/${tenantId}/features/${encodeURIComponent(change.feature.code)}`, body),
    onSuccess: (result) => {
      invalidate()
      onDone(result)
    },
  })

  const problem = save.error instanceof ApiError ? save.error.problem : undefined
  const missing = problem?.code === 'missing_dependencies' ? ((problem.missing as string[][] | undefined) ?? []) : null
  const dependents = problem?.code === 'has_dependents' ? ((problem.dependents as string[] | undefined) ?? []) : null
  const submit = (extra: Partial<FeatureChangeRequest> = {}) =>
    save.mutate({ enable: change.enable, remarks: remarks.trim() || null, ...extra })
  const { feature, enable } = change

  return (
    <Dialog
      open
      onClose={onClose}
      title={`${enable ? 'Switch on' : 'Switch off'} ${feature.name}?`}
      description={
        enable
          ? 'Users of this business with the right permissions can use it straight away.'
          : 'Its menus and APIs stop working for this business. Existing records are kept and come back if you switch it on again.'
      }
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          {missing ? (
            <Button onClick={() => submit({ autoEnableDependencies: true })} disabled={save.isPending}>
              Switch on with requirements
            </Button>
          ) : dependents ? (
            <Button variant="danger" onClick={() => submit({ cascadeDisable: true })} disabled={save.isPending}>
              Switch off all of them
            </Button>
          ) : (
            <Button variant={enable ? 'default' : 'danger'} onClick={() => submit()} disabled={save.isPending}>
              {enable ? 'Switch on' : 'Switch off'}
            </Button>
          )}
        </>
      }
    >
      {missing && (
        <Alert>
          {feature.name} needs {describeGroups(missing, names)}. Switch those on too?
        </Alert>
      )}
      {dependents && (
        <Alert variant="error">
          These features need {feature.name} and would be switched off too: {dependents.map((code) => names.get(code) ?? code).join(', ')}. Their data is kept.
        </Alert>
      )}
      {save.error && !missing && !dependents && <Alert variant="error">{errorMessage(save.error)}</Alert>}
      <Field label="Remarks" hint="Why, for the history (optional). For example: customer upgraded to Pro.">
        {(props) => <Textarea {...props} value={remarks} onChange={(event) => setRemarks(event.target.value)} maxLength={500} />}
      </Field>
    </Dialog>
  )
}

function PlanCard({ tenantId, onApplied }: { tenantId: string; onApplied: (result: FeatureChangeResult) => void }) {
  const invalidate = useInvalidateFeatures(tenantId)
  const [confirming, setConfirming] = useState<{ planCode: string; remarks: string | null } | null>(null)
  const plans = useQuery({ queryKey: ['platform', 'plans'], queryFn: () => api.getJson<PlanView[]>('/api/v1/platform/plans') })
  const apply = useMutation({
    mutationFn: (body: { planCode: string; remarks: string | null }) => api.send<FeatureChangeResult>('POST', `/api/v1/platform/tenants/${tenantId}/plan`, body),
    onSuccess: (result) => {
      invalidate()
      setConfirming(null)
      onApplied(result)
    },
  })

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const planCode = text(form, 'planCode')
    if (planCode) setConfirming({ planCode, remarks: text(form, 'remarks') })
  }
  const plan = plans.data?.find((p) => p.code === confirming?.planCode)

  return (
    <Card>
      <CardHeader>
        <CardTitle>Apply a plan</CardTitle>
        <CardDescription>Sets every switch to match a plan. You can still change single features afterwards.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="flex flex-wrap items-end gap-3">
          <Field label="Plan" className="w-56">
            {(props) => (
              <Select {...props} name="planCode" required defaultValue="">
                <option value="" disabled>
                  Choose a plan
                </option>
                {plans.data?.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Remarks" className="min-w-60 flex-1">
            {(props) => <Textarea {...props} name="remarks" className="min-h-9" rows={1} maxLength={500} />}
          </Field>
          <Button type="submit" variant="outline">
            Apply plan
          </Button>
        </form>
      </CardContent>
      <Dialog
        open={confirming !== null}
        onClose={() => setConfirming(null)}
        title={`Apply the ${plan?.name ?? confirming?.planCode} plan?`}
        description="Features outside the plan are switched off (their data is kept); features in it are switched on."
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirming(null)}>
              Cancel
            </Button>
            <Button onClick={() => confirming && apply.mutate(confirming)} disabled={apply.isPending}>
              Apply plan
            </Button>
          </>
        }
      >
        {apply.error && <Alert variant="error">{errorMessage(apply.error)}</Alert>}
        {plan && <p className="text-sm">Included: {plan.features.join(', ') || 'core features only'}</p>}
      </Dialog>
    </Card>
  )
}

function FeatureHistory({ tenantId, names }: { tenantId: string; names: Names }) {
  const [featureCode, setFeatureCode] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const history = useQuery({
    queryKey: ['platform', 'tenants', tenantId, 'feature-history', featureCode, page, pageSize],
    queryFn: () =>
      api.getJson<PagedResult<FeatureHistoryItem>>(
        `/api/v1/platform/tenants/${tenantId}/features/history?page=${page}&pageSize=${pageSize}${featureCode ? `&featureCode=${encodeURIComponent(featureCode)}` : ''}`,
      ),
    placeholderData: (previous) => previous,
  })

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <CardTitle>Change history</CardTitle>
          <CardDescription>Every switch change for this business, newest first.</CardDescription>
        </div>
        <Select
          aria-label="Filter history by feature"
          className="w-56"
          value={featureCode}
          onChange={(event) => {
            setFeatureCode(event.target.value)
            setPage(1)
          }}
        >
          <option value="">All features</option>
          {[...names.entries()].map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </Select>
      </CardHeader>
      <CardContent>
        <QueryState query={history}>
          {(data) =>
            data.items.length === 0 ? (
              <EmptyState>No changes yet.</EmptyState>
            ) : (
              <div className="space-y-3">
                <ol className="space-y-3 border-l pl-4">
                  {data.items.map((item) => (
                    <li key={item.id} className="relative text-sm">
                      <span
                        aria-hidden
                        className={`absolute top-1.5 -left-[1.3rem] size-2.5 rounded-full ${item.newStatus ? 'bg-success' : 'bg-muted-foreground'}`}
                      />
                      <p>
                        <span className="font-medium">{item.featureName}</span> switched <strong>{item.newStatus ? 'on' : 'off'}</strong>
                        {item.source !== 'manual' && <span className="text-muted-foreground"> ({item.source.replace(/_/g, ' ')})</span>}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {formatDateTime(item.modifiedAt)} · {item.modifiedByName ?? 'System'}
                      </p>
                      {item.remarks && <p className="mt-1 text-sm text-muted-foreground">“{item.remarks}”</p>}
                    </li>
                  ))}
                </ol>
                <Pagination page={data.page} pageSize={data.pageSize} totalCount={data.totalCount} onPageChange={setPage} onPageSizeChange={(size) => (setPageSize(size), setPage(1))} />
              </div>
            )
          }
        </QueryState>
      </CardContent>
    </Card>
  )
}
