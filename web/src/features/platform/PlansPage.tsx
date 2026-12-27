import { type FeatureCatalogItem, type PlanView, type SavePlanRequest, withCore, withFeature, withoutFeature } from '@ims/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { useSearchParams } from 'react-router'
import { PageHeader, QueryState } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { Checkbox, Field, Input, Textarea } from '@/components/ui/form'
import { useCan } from '@/lib/access'
import { api, errorMessage } from '@/lib/api'
import { plansKey, useFeatureCatalog, usePlans } from './queries'

/** Plans: which features each plan gives a business. The default plan is used for new sign-ups. */
export function PlansPage() {
  const { has } = useCan()
  const plans = usePlans()
  const catalog = useFeatureCatalog()
  // The dashboard's New plan button opens the form at once (?new=1).
  const [searchParams] = useSearchParams()
  const [editing, setEditing] = useState<PlanView | 'new' | null>(() => (searchParams.get('new') === '1' ? 'new' : null))
  const canManage = has('platform.plans.manage')
  const names = new Map((catalog.data ?? []).map((f) => [f.code, f.name]))

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader
        title="Plans"
        description="A plan is a set of features. Give a plan to a business on its Features tab. The default plan is used for new sign-ups."
        actions={
          canManage && (
            <Button onClick={() => setEditing('new')} disabled={!catalog.data}>
              <Plus aria-hidden /> New plan
            </Button>
          )
        }
      />
      <QueryState query={plans}>
        {(data) => (
          <div className="grid gap-4 lg:grid-cols-2">
            {data.map((plan) => (
              <Card key={plan.id}>
                <CardContent className="space-y-3 pt-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h2 className="flex flex-wrap items-center gap-2 font-heading text-lg font-semibold">
                        {plan.name}
                        <span className="font-mono text-xs font-normal text-muted-foreground">{plan.code}</span>
                        {plan.isDefault && <Badge variant="success">Default</Badge>}
                      </h2>
                      {plan.description && <p className="text-sm text-muted-foreground">{plan.description}</p>}
                      <p className="mt-1 text-sm">
                        {plan.tenantCount ?? 0} {plan.tenantCount === 1 ? 'business' : 'businesses'} · {plan.features.length} features
                      </p>
                    </div>
                    {canManage && (
                      <Button variant="outline" size="sm" onClick={() => setEditing(plan)} disabled={!catalog.data}>
                        <Pencil aria-hidden /> Edit
                      </Button>
                    )}
                  </div>
                  <ul className="flex flex-wrap gap-1.5" aria-label={`Features in ${plan.name}`}>
                    {plan.features.map((code) => (
                      <li key={code}>
                        <Badge variant="info">{names.get(code) ?? code}</Badge>
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </QueryState>
      {editing && catalog.data && <PlanEditor plan={editing === 'new' ? null : editing} catalog={catalog.data} onClose={() => setEditing(null)} />}
    </div>
  )
}

function PlanEditor({ plan, catalog, onClose }: { plan: PlanView | null; catalog: FeatureCatalogItem[]; onClose: () => void }) {
  const queryClient = useQueryClient()
  const [code, setCode] = useState('')
  const [name, setName] = useState(plan?.name ?? '')
  const [description, setDescription] = useState(plan?.description ?? '')
  const [isDefault, setIsDefault] = useState(plan?.isDefault ?? false)
  const [selected, setSelected] = useState(() => withCore(catalog, new Set(plan?.features ?? [])))
  const save = useMutation({
    mutationFn: (body: SavePlanRequest) =>
      plan ? api.send<PlanView>('PUT', `/api/v1/platform/plans/${plan.code}`, body) : api.send<PlanView>('POST', '/api/v1/platform/plans', body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: plansKey })
      void queryClient.invalidateQueries({ queryKey: ['platform', 'dashboard'] })
      onClose()
    },
  })
  const modules = [...new Set(catalog.map((f) => f.module))]
  const nameOf = (c: string) => catalog.find((f) => f.code === c)?.name ?? c

  const submit = (event: FormEvent) => {
    event.preventDefault()
    save.mutate({ code: plan ? null : code.trim().toUpperCase(), name: name.trim(), description: description.trim() || null, isDefault, features: [...selected] })
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={plan ? `Edit plan ${plan.name}` : 'New plan'}
      description="Ticking a feature also ticks the features it needs. Businesses already on this plan keep their features until you apply the plan to them again."
      className="max-w-3xl"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="plan-form" disabled={save.isPending}>
            {plan ? 'Save plan' : 'Create plan'}
          </Button>
        </>
      }
    >
      <form id="plan-form" onSubmit={submit} className="space-y-4">
        {save.error && <Alert variant="error">{errorMessage(save.error)}</Alert>}
        <div className="grid gap-3 sm:grid-cols-2">
          {!plan && (
            <Field label="Code" hint="Short, in capitals, for example GOLD. It cannot be changed later.">
              {(props) => <Input {...props} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} required maxLength={30} pattern="[A-Za-z][A-Za-z0-9_]{1,29}" />}
            </Field>
          )}
          <Field label="Name">{(props) => <Input {...props} value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} />}</Field>
        </div>
        <Field label="Description">{(props) => <Textarea {...props} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} rows={2} />}</Field>
        <Checkbox
          label={plan?.isDefault ? 'Default plan for new sign-ups (to change it, make another plan the default)' : 'Make this the default plan for new sign-ups'}
          checked={isDefault}
          disabled={plan?.isDefault}
          onChange={(e) => setIsDefault(e.target.checked)}
        />
        <fieldset className="space-y-3">
          <legend className="text-sm font-semibold">Features ({selected.size})</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            {modules.map((module) => (
              <div key={module} className="space-y-1.5">
                <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{module}</p>
                {catalog
                  .filter((f) => f.module === module)
                  .map((f) => (
                    <Checkbox
                      key={f.code}
                      checked={selected.has(f.code)}
                      disabled={f.isCore}
                      onChange={(e) => setSelected((current) => (e.target.checked ? withFeature(catalog, current, f.code) : withoutFeature(catalog, current, f.code)))}
                      label={
                        <>
                          {f.name}
                          {f.isCore && <span className="text-muted-foreground"> (always on)</span>}
                          {f.requiresAll.length > 0 && (
                            <span className="block text-xs text-muted-foreground">Needs {f.requiresAll.map((group) => group.map(nameOf).join(' or ')).join(' and ')}</span>
                          )}
                        </>
                      }
                    />
                  ))}
              </div>
            ))}
          </div>
        </fieldset>
      </form>
    </Dialog>
  )
}
