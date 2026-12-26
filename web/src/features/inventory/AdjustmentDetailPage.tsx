import type { AdjustmentView } from '@ims/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Ban } from 'lucide-react'
import { type FormEvent, type ReactNode, useState } from 'react'
import { Link, Navigate, useParams } from 'react-router'
import { PageHeader, QueryState } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { buttonVariants } from '@/components/ui/button-variants'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { Field, Textarea } from '@/components/ui/form'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { useCan } from '@/lib/access'
import { api, errorMessage } from '@/lib/api'
import { fieldErrors, formatMoney } from '../products/queries'
import { adjustmentPermission, adjustmentTypeLabels, formatDate, formatDateTime, formatQty, formatSigned, inventoryKeys, statusLabels, statusVariant } from './queries'
import { InventoryNav } from './StockPage'

export function AdjustmentDetailPage() {
  const { adjustmentId = '' } = useParams()
  const document = useQuery({
    queryKey: inventoryKeys.adjustment(adjustmentId),
    queryFn: () => api.getJson<AdjustmentView>(`/api/v1/inventory/adjustments/${adjustmentId}`),
  })
  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <QueryState query={document}>{(data) => (data.type === 'physical_count' && data.status === 'draft' ? <Navigate to={`/inventory/counts/${data.id}`} replace /> : <Detail document={data} />)}</QueryState>
    </div>
  )
}

function Detail({ document }: { document: AdjustmentView }) {
  const { can } = useCan()
  const [cancelling, setCancelling] = useState(false)
  const count = document.type === 'physical_count'
  const signed = count || document.type === 'correction'
  const cost = document.lines.some((l) => l.unitCost !== null)
  const canCancel = document.status === 'posted' && can({ permission: adjustmentPermission[document.type] })

  return (
    <>
      <PageHeader
        title={`${adjustmentTypeLabels[document.type]} ${document.adjustmentNo}`}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Badge variant={statusVariant[document.status]}>{statusLabels[document.status]}</Badge>
            {formatDate(document.adjustmentDate)} · {document.warehouseName}
            {document.categoryName && ` · ${document.categoryName}`}
          </span>
        }
        actions={
          <>
            <Link to={count ? '/inventory/counts' : '/inventory/adjustments'} className={buttonVariants({ variant: 'outline' })}>
              <ArrowLeft aria-hidden /> Back
            </Link>
            {canCancel && (
              <Button variant="outline" onClick={() => setCancelling(true)}>
                <Ban aria-hidden /> Cancel document
              </Button>
            )}
          </>
        }
      />
      <InventoryNav />
      <Card>
        <CardContent className="grid gap-3 pt-6 text-sm sm:grid-cols-3">
          <Info label="Reason">{document.reason ?? '—'}</Info>
          <Info label="Posted">{document.postedAt ? `${formatDateTime(document.postedAt)} by ${document.postedByName ?? '—'}` : '—'}</Info>
          {document.totalValue !== null && <Info label="Value">{formatMoney(document.totalValue)}</Info>}
          {document.cancelledAt && (
            <Info label="Cancelled">
              {formatDateTime(document.cancelledAt)} by {document.cancelledByName ?? '—'}: {document.cancelReason}
            </Info>
          )}
        </CardContent>
      </Card>
      {document.status === 'cancelled' && <Alert>This document was cancelled. Its movements were reversed; both stay in the stock ledger.</Alert>}
      <Table>
        <THead>
          <tr>
            <TH>#</TH>
            <TH>Product</TH>
            <TH>Batch</TH>
            {count && <TH className="text-right">Book qty</TH>}
            {count && <TH className="text-right">Counted</TH>}
            <TH className="text-right">{count ? 'Difference' : 'Quantity'}</TH>
            {cost && <TH className="text-right">Cost</TH>}
            {cost && <TH className="text-right">Value</TH>}
          </tr>
        </THead>
        <TBody>
          {document.lines.map((line) => (
            <TR key={line.id}>
              <TD className="text-muted-foreground tabular-nums">{line.lineNo}</TD>
              <TD>
                <Link to={`/inventory/products/${line.productId}`} className="text-primary hover:underline">
                  {line.productName}
                </Link>
                <div className="font-mono text-xs text-muted-foreground">{line.sku}</div>
              </TD>
              <TD className="text-xs">
                {line.batchNo ?? '—'}
                {line.expiryDate && <div className="text-muted-foreground">exp {formatDate(line.expiryDate)}</div>}
              </TD>
              {count && <TD className="text-right tabular-nums">{formatQty(line.systemQty, line.unitDecimals)}</TD>}
              {count && <TD className="text-right tabular-nums">{formatQty(line.countedQty, line.unitDecimals)}</TD>}
              <TD className="text-right tabular-nums">
                {signed ? formatSigned(count ? (line.variance ?? 0) : line.quantity, line.unitDecimals) : formatQty(line.quantity, line.unitDecimals)} {line.baseUnitCode}
                {line.enteredUnitCode && line.enteredQuantity !== null && <div className="text-xs text-muted-foreground">{formatQty(line.enteredQuantity, 3, line.enteredUnitCode)}</div>}
              </TD>
              {cost && <TD className="text-right tabular-nums">{formatMoney(line.unitCost)}</TD>}
              {cost && <TD className="text-right tabular-nums">{formatMoney(line.lineValue)}</TD>}
            </TR>
          ))}
        </TBody>
      </Table>
      {cancelling && <CancelDialog document={document} onClose={() => setCancelling(false)} />}
    </>
  )
}

function Info({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div className="text-muted-foreground">{label}</div>
      <div>{children}</div>
    </div>
  )
}

function CancelDialog({ document, onClose }: { document: AdjustmentView; onClose: () => void }) {
  const queryClient = useQueryClient()
  const cancel = useMutation({
    mutationFn: (reason: string) => api.send<AdjustmentView>('POST', `/api/v1/inventory/adjustments/${document.id}/cancel`, { reason }),
    onSuccess: (updated) => {
      queryClient.setQueryData(inventoryKeys.adjustment(document.id), updated)
      void queryClient.invalidateQueries({ queryKey: inventoryKeys.all })
      onClose()
    },
  })
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    cancel.mutate(String(new FormData(event.currentTarget).get('reason') ?? '').trim())
  }
  const errors = fieldErrors(cancel.error)
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Cancel ${document.adjustmentNo}?`}
      description="Every movement of this document is reversed. Nothing is deleted: the document and its reversal stay on record."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Keep it
          </Button>
          <Button type="submit" form="cancel-adjustment" variant="danger" disabled={cancel.isPending}>
            {cancel.isPending ? 'Cancelling…' : 'Cancel document'}
          </Button>
        </>
      }
    >
      <form id="cancel-adjustment" onSubmit={submit} className="space-y-3" noValidate>
        <Field label="Reason" error={errors.reason}>
          {(props) => <Textarea {...props} name="reason" rows={2} maxLength={300} required autoFocus />}
        </Field>
        {cancel.error && !errors.reason && <Alert variant="error">{errorMessage(cancel.error)}</Alert>}
      </form>
    </Dialog>
  )
}
