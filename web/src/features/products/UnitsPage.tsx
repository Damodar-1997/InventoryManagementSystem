import type { CreateUnitRequest, UnitView } from '@ims/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { PageHeader, QueryState } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field, Input, Select } from '@/components/ui/form'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { useCan } from '@/lib/access'
import { api, errorMessage } from '@/lib/api'
import { text } from '@/lib/formData'
import { ProductsNav } from './ProductsPage'
import { fieldErrors, useUnits } from './queries'

/** Units of measure. The common ones come with every business; add your own (e.g. CTN for cartons). */
export function UnitsPage() {
  const { has } = useCan()
  const units = useUnits()
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState<UnitView | 'new' | null>(null)
  const canManage = has('units.manage')
  const toggle = useMutation({
    mutationFn: (unit: UnitView) => api.send<UnitView>('POST', `/api/v1/units/${unit.id}/${unit.isActive ? 'deactivate' : 'activate'}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['units'] }),
  })

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader
        title="Products"
        description="Units products are counted, bought and sold in. Packs such as a box of 12 are set on each product."
        actions={
          canManage && (
            <Button onClick={() => setEditing('new')}>
              <Plus aria-hidden /> Add unit
            </Button>
          )
        }
      />
      <ProductsNav />
      {toggle.error && <Alert variant="error">{errorMessage(toggle.error)}</Alert>}
      <QueryState query={units}>
        {(data) => (
          <Table>
            <THead>
              <tr>
                <TH>Code</TH>
                <TH>Name</TH>
                <TH>Decimals</TH>
                <TH>GST UQC</TH>
                <TH>Status</TH>
                {canManage && <TH className="text-right">Actions</TH>}
              </tr>
            </THead>
            <TBody>
              {[...data]
                .sort((a, b) => a.code.localeCompare(b.code))
                .map((unit) => (
                  <TR key={unit.id}>
                    <TD className="font-mono font-medium">{unit.code}</TD>
                    <TD>
                      {unit.name} {unit.isSystem && <Badge className="ml-1">Standard</Badge>}
                    </TD>
                    <TD>{unit.decimalPlaces === 0 ? 'Whole numbers' : `Up to ${unit.decimalPlaces}`}</TD>
                    <TD className="font-mono">{unit.uqcCode ?? '—'}</TD>
                    <TD>{unit.isActive ? <Badge variant="success">Active</Badge> : <Badge>Inactive</Badge>}</TD>
                    {canManage && (
                      <TD className="text-right whitespace-nowrap">
                        <Button variant="ghost" size="sm" onClick={() => setEditing(unit)} aria-label={`Edit ${unit.code}`}>
                          <Pencil aria-hidden /> Edit
                        </Button>
                        <Button variant="ghost" size="sm" disabled={toggle.isPending} onClick={() => toggle.mutate(unit)}>
                          {unit.isActive ? 'Deactivate' : 'Activate'}
                        </Button>
                      </TD>
                    )}
                  </TR>
                ))}
            </TBody>
          </Table>
        )}
      </QueryState>
      {editing && <UnitDialog unit={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </div>
  )
}

function UnitDialog({ unit, onClose }: { unit: UnitView | undefined; onClose: () => void }) {
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: (body: CreateUnitRequest) => (unit ? api.send<UnitView>('PUT', `/api/v1/units/${unit.id}`, body) : api.send<UnitView>('POST', '/api/v1/units', body)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['units'] })
      onClose()
    },
  })
  const errors = fieldErrors(save.error)

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    save.mutate({ code: unit?.code ?? text(form, 'code') ?? '', name: text(form, 'name') ?? '', decimalPlaces: Number(form.get('decimalPlaces')), uqcCode: text(form, 'uqcCode') })
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={unit ? `Edit ${unit.code}` : 'Add unit'}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="unit-form" disabled={save.isPending}>
            {save.isPending ? 'Saving…' : 'Save'}
          </Button>
        </>
      }
    >
      <form id="unit-form" onSubmit={onSubmit} className="space-y-4">
        {save.error && Object.keys(errors).length === 0 && <Alert variant="error">{errorMessage(save.error)}</Alert>}
        {!unit && (
          <Field label="Code" error={errors.code} hint="Short, e.g. CTN. Cannot be changed later.">
            {(props) => <Input {...props} name="code" required maxLength={10} className="font-mono uppercase" autoComplete="off" />}
          </Field>
        )}
        <Field label="Name" error={errors.name}>
          {(props) => <Input {...props} name="name" defaultValue={unit?.name} required maxLength={50} />}
        </Field>
        <Field label="Quantities" error={errors.decimalPlaces} hint={unit ? 'Once products use it, decimals can be increased but not reduced.' : undefined}>
          {(props) => (
            <Select {...props} name="decimalPlaces" defaultValue={String(unit?.decimalPlaces ?? 0)}>
              <option value="0">Whole numbers only (pieces, boxes)</option>
              <option value="1">Up to 1 decimal</option>
              <option value="2">Up to 2 decimals</option>
              <option value="3">Up to 3 decimals (kg, litres)</option>
            </Select>
          )}
        </Field>
        <Field label="GST UQC" error={errors.uqcCode} hint="The 3-letter Unique Quantity Code for GST returns, e.g. NOS, KGS, BOX.">
          {(props) => <Input {...props} name="uqcCode" defaultValue={unit?.uqcCode ?? ''} maxLength={3} className="font-mono uppercase" autoComplete="off" />}
        </Field>
      </form>
    </Dialog>
  )
}
