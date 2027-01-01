import type { CategoryValue, DashboardView, ReportWho, SalesPeriod, SalesTrends, StockAlert, TopProduct } from '@ims/shared'
import { AlertTriangle, Boxes, CalendarCheck, CalendarDays, CalendarRange, ChartPie, CircleX, HandCoins, Landmark, type LucideIcon, Package, Plus, Wallet } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Link } from 'react-router'
import { QueryState } from '@/components/common'
import { DownloadButton } from '@/components/ExportButtons'
import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button-variants'
import { Card } from '@/components/ui/card'
import { useCan } from '@/lib/access'
import { cn } from '@/lib/utils'
import { formatMoney } from '../products/queries'
import { formatDate } from '../inventory/queries'
import { formatReportValue, useDashboard } from '../reports/queries'
import { OnlyMineNote, WhoToggle } from '../reports/WhoToggle'

/**
 * The business at a glance, laid out after the admin design: figure cards, a sales trend, stock health, best sellers
 * and stock alerts. Each part appears only when the business has the module and the user may see it.
 */
export function DashboardPage() {
  const { context: me, has } = useCan()
  const [who, setWho] = useState<ReportWho>('all')
  const dashboard = useDashboard(who)
  const data = dashboard.data
  const hasSales = data?.todaySales != null
  const canBill = has('sales.invoice.create') && (me?.enabledFeatures.includes('SALES') ?? false)
  return (
    <div className="mx-auto max-w-[1440px] space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight">Dashboard</h1>
          <p className="text-sm text-muted-foreground">
            {me?.tenant ? `Welcome, ${me.user.fullName}.` : 'Welcome.'} Figures cover the branches you work in
            {hasSales && (data.who === 'mine' ? ' · sales are your own bills' : ' · sales of all users')} · Currency: INR (₹)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          {hasSales && (data.canSeeEveryone ? <WhoToggle value={who} onChange={setWho} /> : <OnlyMineNote />)}
          <DownloadButton path={`/api/v1/dashboard/export?who=${who}`} fallback="dashboard.pdf" label="Export PDF" title="Download the dashboard as a PDF" disabled={!data} />
          {canBill && (
            <Link to="/billing" className={buttonVariants()}>
              <Plus aria-hidden /> New bill
            </Link>
          )}
        </div>
      </div>
      <QueryState query={dashboard}>{(data) => <Board data={data} reports={has('reports.view')} />}</QueryState>
    </div>
  )
}

type Tone = 'success' | 'warning' | 'danger' | 'primary'

interface Figure {
  label: string
  value: string
  detail?: string
  detailTone?: Tone
  valueTone?: Tone
  icon: LucideIcon
  iconTone?: Tone
  to?: string
}

const text: Record<Tone, string> = { success: 'text-success', warning: 'text-warning', danger: 'text-danger', primary: 'text-primary' }

function Board({ data, reports }: { data: DashboardView; reports: boolean }) {
  const link = (code: string) => (reports ? `/reports/${code}` : undefined)
  const count = (value: number) => formatReportValue(value, 'number')

  const stock: Figure[] = []
  if (data.products !== null)
    stock.push({
      label: 'Products',
      value: count(data.products),
      detail: data.categories !== null ? `Across ${count(data.categories)} ${data.categories === 1 ? 'category' : 'categories'}` : 'Active products',
      icon: Package,
      to: '/products',
    })
  if (data.availableStock !== null)
    stock.push({ label: 'Stock available', value: formatReportValue(data.availableStock, 'quantity'), detail: 'All units added together', detailTone: 'success', icon: Boxes, to: link('stock-availability') })
  if (data.lowStock !== null)
    stock.push({
      label: 'Low stock',
      value: count(data.lowStock),
      detail: 'At or below minimum',
      valueTone: data.lowStock > 0 ? 'warning' : undefined,
      icon: AlertTriangle,
      iconTone: 'warning',
      to: link('low-stock'),
    })
  if (data.outOfStock !== null)
    stock.push({
      label: 'Out of stock',
      value: count(data.outOfStock),
      detail: 'Nothing left to sell',
      valueTone: data.outOfStock > 0 ? 'danger' : undefined,
      icon: CircleX,
      iconTone: 'danger',
      to: link('low-stock'),
    })
  if (data.stockValue !== null) stock.push({ label: 'Stock value', value: formatMoney(data.stockValue), detail: 'At average cost', icon: Landmark, to: link('inventory-valuation') })

  const sales: Figure[] = []
  if (data.todaySales) sales.push({ label: "Today's sales", value: formatMoney(data.todaySales.amount), detail: bills(data.todaySales.bills), detailTone: 'success', icon: CalendarCheck, to: link('sales-daily') })
  if (data.weekSales) sales.push({ label: 'This week', value: formatMoney(data.weekSales.amount), detail: `${bills(data.weekSales.bills)} since Monday`, icon: CalendarRange, to: link('sales-weekly') })
  if (data.monthSales)
    sales.push({
      label: 'This month',
      value: formatMoney(data.monthSales.amount),
      detail: data.monthGrossProfit !== null ? `Profit ${formatMoney(data.monthGrossProfit)}${data.monthMargin !== null ? ` · ${formatReportValue(data.monthMargin, 'percent')} margin` : ''}` : bills(data.monthSales.bills),
      detailTone: data.monthGrossProfit !== null && data.monthGrossProfit < 0 ? 'danger' : 'success',
      icon: CalendarDays,
      to: link('sales-monthly'),
    })
  if (data.yearSales)
    sales.push({ label: 'This financial year', value: formatMoney(data.yearSales.amount), valueTone: 'primary', detail: `${bills(data.yearSales.bills)} since 1 April`, icon: Wallet, to: link('sales-yearly') })
  if (data.customerDues !== null)
    sales.push({
      label: 'Pending customer payments',
      value: formatMoney(data.customerDues),
      detail: `${count(data.customersWithDues ?? 0)} ${data.customersWithDues === 1 ? 'customer' : 'customers'}`,
      valueTone: data.customerDues > 0 ? 'warning' : undefined,
      icon: HandCoins,
      iconTone: 'warning',
      to: link('customer-outstanding'),
    })

  const health = data.healthyStock !== null && data.lowStock !== null && data.outOfStock !== null
  if (stock.length === 0 && sales.length === 0) {
    return <p className="text-sm text-muted-foreground">Business figures appear here once you have access to sales or stock.</p>
  }

  return (
    <div className="space-y-6">
      <section aria-label="Business figures" className="space-y-4">
        {[stock, sales]
          .filter((row) => row.length > 0)
          .map((row, index) => (
            <ul key={index} className="bento-figures grid items-stretch gap-4 sm:grid-cols-2 lg:grid-cols-5">
              {row.map((figure) => (
                <li key={figure.label}>
                  <FigureCard {...figure} />
                </li>
              ))}
            </ul>
          ))}
      </section>

      {(data.salesTrends || health) && (
        <div className="grid items-stretch gap-6 lg:grid-cols-3">
          {data.salesTrends && <TrendCard trends={data.salesTrends} className={health ? 'lg:col-span-2' : 'lg:col-span-3'} />}
          {health && (
            <StockHealth
              healthy={data.healthyStock!}
              low={data.lowStock!}
              out={data.outOfStock!}
              categories={data.stockValueByCategory}
              className={data.salesTrends ? undefined : 'lg:col-span-3'}
            />
          )}
        </div>
      )}

      {(data.topProducts || data.stockAlerts) && (
        <div className="grid items-start gap-6 lg:grid-cols-3">
          {data.topProducts && (
            <TopSellers
              products={data.topProducts}
              showStock={data.stockAlerts !== null}
              reportLink={link('sales-by-product')}
              className={data.stockAlerts ? 'lg:col-span-2' : 'lg:col-span-3'}
            />
          )}
          {data.stockAlerts && <Alerts alerts={data.stockAlerts} total={(data.lowStock ?? 0) + (data.outOfStock ?? 0)} reportLink={link('low-stock')} />}
        </div>
      )}
    </div>
  )
}

function bills(count: number) {
  return `${formatReportValue(count, 'number')} ${count === 1 ? 'bill' : 'bills'}`
}

function FigureCard({ label, value, detail, detailTone, valueTone, icon: Icon, iconTone = 'primary', to }: Figure) {
  const body: ReactNode = (
    <Card className={cn('flex h-full flex-col justify-between gap-2 p-4 transition-colors', to && 'hover:border-primary')}>
      <div className="flex items-center justify-between gap-1">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <Icon className={cn('size-5 shrink-0', text[iconTone])} aria-hidden />
      </div>
      <div>
        <p className={cn('font-heading text-xl font-semibold tabular-nums', valueTone && text[valueTone])}>{value}</p>
        {detail && <p className={cn('mt-1 text-xs', detailTone ? text[detailTone] : 'text-muted-foreground')}>{detail}</p>}
      </div>
    </Card>
  )
  return to ? (
    <Link to={to} aria-label={`${label}: ${value}`} className="block h-full rounded-lg">
      {body}
    </Link>
  ) : (
    body
  )
}

function Panel({ title, description, action, className, children }: { title: string; description?: string; action?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <Card className={cn('flex flex-col gap-4 p-6', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-heading text-base font-semibold">{title}</h2>
          {description && <p className="text-xs text-muted-foreground">{description}</p>}
        </div>
        {action}
      </div>
      {children}
    </Card>
  )
}

const periods = [
  { key: 'daily', label: 'Daily', describe: (n: number) => `last ${n} days` },
  { key: 'weekly', label: 'Weekly', describe: (n: number) => `last ${n} weeks` },
  { key: 'monthly', label: 'Monthly', describe: (n: number) => `last ${n} months` },
] as const

/** Sales as bars for days, weeks or months; each bar names its period and amount for screen readers and on hover. */
function TrendCard({ trends, className }: { trends: SalesTrends; className?: string }) {
  const [period, setPeriod] = useState<(typeof periods)[number]['key']>('daily')
  const chosen = periods.find((p) => p.key === period)!
  const items: SalesPeriod[] = trends[period]
  const max = Math.max(...items.map((d) => d.amount), 0)
  const total = items.reduce((sum, d) => sum + d.amount, 0)
  const peak = items.find((d) => d.amount === max && max > 0)
  const columns = { gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }
  const name = (item: SalesPeriod) => (period === 'daily' ? formatDate(item.start) : period === 'weekly' ? `Week from ${formatDate(item.start)}` : item.label)

  return (
    <Panel
      title="Sales trend"
      description={`Sales, ${chosen.describe(items.length)} · Total ${formatMoney(total)}${peak ? ` · Peak ${formatMoney(peak.amount)}` : ''}`}
      className={className}
      action={
        <div role="group" aria-label="Sales trend period" className="inline-flex rounded-md border bg-muted p-1">
          {periods.map((p) => (
            <button
              key={p.key}
              type="button"
              aria-pressed={p.key === period}
              onClick={() => setPeriod(p.key)}
              className={cn('rounded-sm px-2 py-1 text-xs font-medium transition-colors', p.key === period ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}
            >
              {p.label}
            </button>
          ))}
        </div>
      }
    >
      <div>
        <ol className="grid h-52 items-end gap-1 border-b pt-4 sm:gap-2" style={columns} aria-label={`Sales by ${period === 'daily' ? 'day' : period === 'weekly' ? 'week' : 'month'}`}>
          {items.map((item) => {
            const label = `${name(item)}: ${formatMoney(item.amount)}, ${bills(item.bills)}`
            return (
              <li key={item.start} className="flex h-full flex-col justify-end" title={label} aria-label={label}>
                <div
                  className={cn('w-full rounded-t-sm', item === items.at(-1) ? 'bg-primary' : 'bg-primary/70')}
                  style={{ height: max > 0 ? `${Math.max((item.amount / max) * 100, item.amount > 0 ? 2 : 0)}%` : '0%' }}
                />
              </li>
            )
          })}
        </ol>
        <div className="grid gap-1 pt-2 text-center sm:gap-2" style={columns} aria-hidden>
          {items.map((item, index) => (
            <span
              key={item.start}
              className={cn(
                'truncate text-[11px] font-semibold text-muted-foreground',
                index === items.length - 1 && 'text-primary',
                period === 'daily' && index % 2 === 1 && index !== items.length - 1 && 'max-sm:invisible',
              )}
            >
              {period === 'daily' ? item.label.split(' ')[0] : item.label}
            </span>
          ))}
        </div>
      </div>
    </Panel>
  )
}

function StockHealth({ healthy, low, out, categories, className }: { healthy: number; low: number; out: number; categories: CategoryValue[] | null; className?: string }) {
  const total = healthy + low + out
  const share = (n: number) => (total > 0 ? (n / total) * 100 : 0)
  const rows = [
    { label: 'Healthy stock', count: healthy, dot: 'bg-success', box: 'bg-muted', value: '' },
    { label: 'Low stock', count: low, dot: 'bg-warning', box: 'bg-warning-container/60', value: 'text-warning' },
    { label: 'Out of stock', count: out, dot: 'bg-danger', box: 'bg-danger-container/60', value: 'text-danger' },
  ]
  return (
    <Panel title="Stock overview" description={`${formatReportValue(total, 'number')} active products`} action={<ChartPie className="size-5 text-primary" aria-hidden />} className={className}>
      <div
        className="flex h-3 w-full overflow-hidden rounded-full bg-accent"
        role="img"
        aria-label={`Healthy ${healthy}, low ${low}, out of stock ${out}`}
      >
        <div className="h-full bg-success" style={{ width: `${share(healthy)}%` }} />
        <div className="h-full bg-warning" style={{ width: `${share(low)}%` }} />
        <div className="h-full bg-danger" style={{ width: `${share(out)}%` }} />
      </div>
      <ul className="space-y-2">
        {rows.map((row) => (
          <li key={row.label} className={cn('flex items-center justify-between rounded-md p-2 text-sm', row.box)}>
            <span className="flex items-center gap-2">
              <span className={cn('size-2.5 shrink-0 rounded-full', row.dot)} aria-hidden />
              {row.label}
            </span>
            <span className={cn('font-medium tabular-nums', row.value)}>
              {formatReportValue(row.count, 'number')} {row.count === 1 ? 'product' : 'products'}
            </span>
          </li>
        ))}
      </ul>
      {categories && categories.length > 0 && (
        <div className="space-y-1 border-t pt-3">
          <p className="text-xs font-medium text-muted-foreground">Top categories by stock value</p>
          <ul className="space-y-1">
            {categories.map((category) => (
              <li key={category.name} className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">{category.name}</span>
                <span className="font-medium tabular-nums">{formatMoney(category.value)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  )
}

function StockBadge({ product }: { product: TopProduct }) {
  const left = `${formatReportValue(product.available, 'quantity')}`
  if (product.level === 'out') return <Badge variant="danger">Out of stock ({left})</Badge>
  if (product.level === 'low') return <Badge variant="warning">Low stock ({left})</Badge>
  if (product.level === 'ok') return <Badge variant="success">In stock ({left})</Badge>
  return null
}

function TopSellers({ products, showStock, reportLink, className }: { products: TopProduct[]; showStock: boolean; reportLink?: string; className?: string }) {
  return (
    <Panel
      title="Top-selling products"
      description="Best sellers this month by sales value"
      className={className}
      action={
        reportLink && (
          <Link to={reportLink} className={buttonVariants({ variant: 'ghost', size: 'sm', className: 'text-primary' })}>
            View sales report
          </Link>
        )
      }
    >
      {products.length === 0 ? (
        <p className="text-sm text-muted-foreground">No sales yet this month.</p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full min-w-[640px] border-collapse text-left text-sm">
            <thead className="border-b bg-muted text-xs font-medium text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">SKU</th>
                <th scope="col" className="px-4 py-2 font-medium">Product</th>
                <th scope="col" className="px-4 py-2 font-medium">Category</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">Sold</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">Selling price</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">Sales</th>
                {showStock && <th scope="col" className="px-4 py-2 font-medium">Stock</th>}
              </tr>
            </thead>
            <tbody className="divide-y">
              {products.map((product) => (
                <tr key={product.productId} className="transition-colors hover:bg-muted">
                  <td className="px-4 py-2 font-mono text-xs text-muted-foreground">{product.sku}</td>
                  <td className="px-4 py-2 font-medium">
                    <Link to={`/inventory/products/${product.productId}`} className="hover:text-primary hover:underline">
                      {product.name}
                    </Link>
                  </td>
                  <td className="px-4 py-2 text-muted-foreground">{product.category ?? '—'}</td>
                  <td className="px-4 py-2 text-right tabular-nums">
                    {formatReportValue(product.quantity, 'quantity')} {product.unitCode}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">{formatMoney(product.sellingPrice)}</td>
                  <td className="px-4 py-2 text-right font-medium tabular-nums">{formatMoney(product.amount)}</td>
                  {showStock && (
                    <td className="px-4 py-2">
                      <StockBadge product={product} />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  )
}

function Alerts({ alerts, total, reportLink }: { alerts: StockAlert[]; total: number; reportLink?: string }) {
  return (
    <Panel
      title="Stock alerts"
      description="Products to restock"
      action={total > 0 && <Badge variant="danger">{formatReportValue(total, 'number')} active</Badge>}
    >
      {alerts.length === 0 ? (
        <p className="text-sm text-muted-foreground">Every product is above its minimum stock.</p>
      ) : (
        <ul className="space-y-2" aria-label="Stock alerts">
          {alerts.map((alert) => (
            <li
              key={alert.productId}
              className={cn(
                'flex items-start justify-between gap-2 rounded-md border p-2',
                alert.level === 'out' ? 'border-danger/20 bg-danger-container/40' : 'border-warning/20 bg-warning-container/40',
              )}
            >
              <div className="min-w-0">
                <p className="truncate text-xs font-medium">{alert.name}</p>
                <p className={cn('text-xs', alert.level === 'out' ? 'text-danger' : 'text-warning')}>
                  {alert.level === 'out' ? 'Out of stock' : 'Low stock'} ({formatReportValue(alert.available, 'quantity')} {alert.unitCode}
                  {alert.minStock !== null && ` · Min: ${formatReportValue(alert.minStock, 'quantity')}`})
                </p>
              </div>
              <Link
                to={`/inventory/products/${alert.productId}`}
                className={buttonVariants({ variant: alert.level === 'out' ? 'default' : 'outline', size: 'sm', className: 'h-7 shrink-0 px-2 text-xs' })}
                aria-label={`View stock of ${alert.name}`}
              >
                View
              </Link>
            </li>
          ))}
        </ul>
      )}
      {reportLink && total > alerts.length && (
        <Link to={reportLink} className="text-sm font-medium text-primary hover:underline">
          See all {formatReportValue(total, 'number')} in the low stock report
        </Link>
      )}
    </Panel>
  )
}
