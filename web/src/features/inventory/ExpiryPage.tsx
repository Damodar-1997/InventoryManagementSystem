import { type ExpiringBatchView, type InventorySettings, type ProductStockView, toQuery } from '@ims/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { EmptyState, PageHeader, QueryState } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button-variants'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Select } from '@/components/ui/form'
import { Switch } from '@/components/ui/switch'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { useCan } from '@/lib/access'
import { api, errorMessage } from '@/lib/api'
import { formatMoney } from '../products/queries'
import { formatDate, formatQty, inventoryKeys } from './queries'
import { useFilters } from './hooks'
import { InventoryNav, WarehouseFilter } from './StockPage'

/** Batches in stock that expire soon, expired ones first: what to sell first, return or write off. */
export function ExpiryPage() {
  const { can } = useCan()
  const { params, update } = useFilters()
  const days = params.get('days') ?? '30'
  const warehouseId = params.get('warehouse') ?? ''
  const query = { days, warehouseId: warehouseId || undefined }
  const expiring = useQuery({
    queryKey: inventoryKeys.expiring(query),
    queryFn: () => api.getJson<ExpiringBatchView[]>(`/api/v1/inventory/expiring${toQuery(query)}`),
  })
  const canWriteOff = can({ permission: 'inventory.adjust' })
  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader title="Inventory" description="Batches in stock that have expired or expire soon." />
      <InventoryNav />
      <div className="flex flex-wrap gap-2">
        <Select aria-label="Expiring within" className="w-48" value={days} onChange={(event) => update({ days: event.target.value })}>
          <option value="0">Expired already</option>
          <option value="7">Within 7 days</option>
          <option value="30">Within 30 days</option>
          <option value="60">Within 60 days</option>
          <option value="90">Within 90 days</option>
          <option value="180">Within 6 months</option>
        </Select>
        <WarehouseFilter value={warehouseId} onChange={(value) => update({ warehouse: value })} />
      </div>
      <QueryState query={expiring}>
        {(rows) =>
          rows.length === 0 ? (
            <EmptyState>Nothing in stock expires in this period.</EmptyState>
          ) : (
            <Table>
              <THead>
                <tr>
                  <TH>Product</TH>
                  <TH>Batch</TH>
                  <TH>Expiry</TH>
                  <TH>Warehouse</TH>
                  <TH className="text-right">In stock</TH>
                  {rows.some((r) => r.stockValue !== null) && <TH className="text-right">Value</TH>}
                  {canWriteOff && (
                    <TH>
                      <span className="sr-only">Actions</span>
                    </TH>
                  )}
                </tr>
              </THead>
              <TBody>
                {rows.map((row) => (
                  <TR key={`${row.batchId}-${row.warehouseId}`}>
                    <TD>
                      <Link to={`/inventory/products/${row.productId}`} className="font-medium text-primary hover:underline">
                        {row.productName}
                      </Link>
                      <div className="font-mono text-xs text-muted-foreground">{row.sku}</div>
                    </TD>
                    <TD className="font-mono text-xs">{row.batchNo}</TD>
                    <TD className="whitespace-nowrap">
                      {formatDate(row.expiryDate)}{' '}
                      {row.daysToExpiry < 0 ? (
                        <Badge variant="danger">Expired</Badge>
                      ) : (
                        <Badge variant={row.daysToExpiry <= 7 ? 'warning' : 'neutral'}>{row.daysToExpiry === 0 ? 'Today' : `${row.daysToExpiry} days`}</Badge>
                      )}
                    </TD>
                    <TD>{row.warehouseName}</TD>
                    <TD className="text-right tabular-nums">{formatQty(row.onHand, 3, row.unitCode)}</TD>
                    {row.stockValue !== null && <TD className="text-right tabular-nums">{formatMoney(row.stockValue)}</TD>}
                    {canWriteOff && (
                      <TD className="text-right">
                        {row.daysToExpiry < 0 && (
                          <Link to={`/inventory/adjustments/new?type=expiry&product=${row.productId}`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                            Write off
                          </Link>
                        )}
                      </TD>
                    )}
                  </TR>
                ))}
              </TBody>
            </Table>
          )
        }
      </QueryState>
    </div>
  )
}

/** Business settings: whether stock may go below zero (refused by default). */
export function InventorySettingsCard() {
  const { has } = useCan()
  const queryClient = useQueryClient()
  const settings = useQuery({ queryKey: inventoryKeys.settings, queryFn: () => api.getJson<InventorySettings>('/api/v1/inventory/settings') })
  const save = useMutation({
    mutationFn: (body: InventorySettings) => api.send<InventorySettings>('PUT', '/api/v1/inventory/settings', body),
    onSuccess: (saved) => queryClient.setQueryData(inventoryKeys.settings, saved),
  })
  return (
    <Card>
      <CardHeader>
        <CardTitle>Inventory</CardTitle>
        <CardDescription>When stock may not go below zero, a sale or issue larger than the stock is refused.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <QueryState query={settings}>
          {(data) => (
            <label className="flex items-center gap-3 text-sm">
              <Switch
                checked={data.allowNegativeStock}
                disabled={!has('settings.manage') || save.isPending}
                onCheckedChange={(checked) => save.mutate({ allowNegativeStock: checked })}
                aria-label="Allow stock below zero"
              />
              Allow stock below zero
            </label>
          )}
        </QueryState>
        {save.error && <Alert variant="error">{errorMessage(save.error)}</Alert>}
      </CardContent>
    </Card>
  )
}

/** In the product editor: the product's stock with links to its stock card and to opening stock. */
export function ProductStockNote({ productId }: { productId: string | undefined }) {
  const { can } = useCan()
  const visible = can({ feature: 'INVENTORY', permission: 'inventory.view' })
  const stock = useQuery({
    queryKey: inventoryKeys.product(productId ?? ''),
    queryFn: () => api.getJson<ProductStockView>(`/api/v1/inventory/products/${productId}/stock`),
    enabled: visible && !!productId,
  })
  if (!visible) return <>Stock is kept by the Inventory module, which is not switched on for your business.</>
  if (!productId) return <>After saving, enter the product&apos;s opening stock under Inventory.</>
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {stock.data && (
        <span>
          In stock: <strong className="tabular-nums">{formatQty(stock.data.onHand, stock.data.unitDecimals, stock.data.unitCode)}</strong>
        </span>
      )}
      <Link to={`/inventory/products/${productId}`} className="text-primary hover:underline">
        Stock card
      </Link>
      {can({ permission: 'inventory.opening_stock' }) && (
        <Link to={`/inventory/adjustments/new?type=opening&product=${productId}`} className="text-primary hover:underline">
          Enter opening stock
        </Link>
      )}
    </span>
  )
}
