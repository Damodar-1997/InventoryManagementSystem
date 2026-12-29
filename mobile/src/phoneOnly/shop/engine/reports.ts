import type { CategoryValue, DashboardView, InvoiceView, ReportWho, SalesFigure, SalesPeriod, StockAlert, TopProduct } from '@ims/shared'
import { levelOf } from './stock'
import { featureOn, has, localDate, need, onMainPhone, round, toRupees, type Ctx } from './support'

/** The dashboard and the shop's reports, worked out from the bills and stock on the phone (DashboardReport). */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const parse = (date: string) => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return new Date(y, m - 1, d)
}
/** The first moment of a local date, as the saved time stamps are written. */
const startOf = (date: string) => parse(date).toISOString()
const addDays = (date: string, days: number) => {
  const d = parse(date)
  d.setDate(d.getDate() + days)
  return localDate(d)
}
const addMonths = (date: string, months: number) => {
  const d = parse(date)
  return localDate(new Date(d.getFullYear(), d.getMonth() + months, 1))
}
const mondayOf = (date: string) => addDays(date, -((parse(date).getDay() + 6) % 7))
const label = (date: string) => `${date.slice(8, 10)} ${MONTHS[Number(date.slice(5, 7)) - 1]}`

interface Scope {
  /** created_by filter, or null for everyone. */
  userId: string | null
  /** A staff phone sees only its own bills and payments (design 11 §6); null on the owner's phone. */
  phoneId: string | null
}

const scopeOf = (ctx: Ctx, userId: string | null): Scope => ({ userId, phoneId: onMainPhone(ctx) ? null : (ctx.phone.id ?? '') })

/** The scope's SQL for a table with created_by and phone_id (alias with its dot, like 'i.'). */
function scopeSql(scope: Scope, alias = ''): { sql: string; args: string[] } {
  let sql = ''
  const args: string[] = []
  if (scope.userId) {
    sql += ` AND ${alias}created_by = ?`
    args.push(scope.userId)
  }
  if (scope.phoneId !== null) {
    sql += ` AND ${alias}phone_id = ?`
    args.push(scope.phoneId)
  }
  return { sql, args }
}

async function salesBetween(ctx: Ctx, scope: Scope, from: string, toExclusive: string): Promise<SalesFigure> {
  const row = await ctx.db.getFirstAsync<{ n: number; total: number | null }>(
    `SELECT COUNT(*) AS n, SUM(grand_paise) AS total FROM invoices WHERE status = 'posted' AND created_at >= ? AND created_at < ?${scopeSql(scope).sql}`,
    ...[startOf(from), startOf(toExclusive), ...scopeSql(scope).args],
  )
  return { amount: toRupees(row?.total ?? 0), bills: row?.n ?? 0 }
}

async function linesBetween(ctx: Ctx, scope: Scope, from: string, toExclusive: string) {
  return ctx.db.getAllAsync<{ product_id: string; quantity: number; total: number; taxable: number; cost: number }>(
    `SELECT l.product_id, SUM(l.base_quantity) AS quantity, SUM(l.total_paise) AS total, SUM(l.taxable_paise) AS taxable, SUM(l.cost_paise) AS cost
       FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
      WHERE i.status = 'posted' AND i.created_at >= ? AND i.created_at < ?${scopeSql(scope, 'i.').sql}
      GROUP BY l.product_id`,
    ...[startOf(from), startOf(toExclusive), ...scopeSql(scope, 'i.').args],
  )
}

interface StockLine {
  id: string
  name: string
  sku: string
  unit_code: string
  min_stock_level: number | null
  category_name: string | null
  selling_paise: number
  quantity: number | null
  avg_cost_paise: number | null
}

async function stockLines(ctx: Ctx): Promise<StockLine[]> {
  return ctx.db.getAllAsync<StockLine>(
    `SELECT p.id, p.name, p.sku, u.code AS unit_code, p.min_stock_level, c.name AS category_name, p.selling_paise, s.quantity, s.avg_cost_paise
       FROM products p JOIN units u ON u.id = p.base_unit_id LEFT JOIN categories c ON c.id = p.category_id
       LEFT JOIN stock s ON s.product_id = p.id AND s.warehouse_id = ?
      WHERE p.status = 'active'`,
    ctx.warehouse.id,
  )
}

function stockAlertsOf(lines: StockLine[], count: number): StockAlert[] {
  return lines
    .map((p) => ({ p, available: round(p.quantity ?? 0, 3), level: levelOf(p.quantity ?? 0, p.min_stock_level) }))
    .filter((x) => x.level !== 'ok')
    .sort((a, b) => (a.level === b.level ? (b.p.min_stock_level ?? 0) - b.available - ((a.p.min_stock_level ?? 0) - a.available) || a.p.name.localeCompare(b.p.name) : a.level === 'out' ? -1 : 1))
    .slice(0, count)
    .map(({ p, available, level }) => ({ productId: p.id, name: p.name, sku: p.sku, unitCode: p.unit_code, available, minStock: p.min_stock_level, level: level as 'low' | 'out' }))
}

export async function dashboard(ctx: Ctx, who: string | null): Promise<DashboardView> {
  need(ctx, { permission: 'dashboard.view' })
  const today = localDate()
  const tomorrow = addDays(today, 1)
  const canSeeEveryone = has(ctx, 'reports.all_users') && has(ctx, 'sales.view')
  const mine: ReportWho = canSeeEveryone && who !== 'mine' ? 'all' : 'mine'
  const scope = scopeOf(ctx, mine === 'mine' ? ctx.actor.user.id : null)
  const seesCost = has(ctx, 'products.cost.view')
  const seesProducts = featureOn(ctx, 'PRODUCTS') && has(ctx, 'products.view')
  const seesStock = featureOn(ctx, 'INVENTORY') && has(ctx, 'inventory.view')
  const seesSales = featureOn(ctx, 'SALES') && (has(ctx, 'sales.view') || has(ctx, 'sales.invoice.create'))
  const seesDues = featureOn(ctx, 'SALES') && has(ctx, 'sales.view') && featureOn(ctx, 'CUSTOMERS') && has(ctx, 'customers.view')

  const lines = seesProducts || seesStock ? await stockLines(ctx) : []
  const view: DashboardView = {
    today,
    products: seesProducts ? lines.length : null,
    categories: seesProducts ? new Set(lines.map((l) => l.category_name).filter(Boolean)).size : null,
    availableStock: null,
    stockValue: null,
    healthyStock: null,
    lowStock: null,
    outOfStock: null,
    stockAlerts: null,
    stockValueByCategory: null,
    todaySales: null,
    weekSales: null,
    monthSales: null,
    yearSales: null,
    monthGrossProfit: null,
    monthMargin: null,
    customerDues: null,
    customersWithDues: null,
    salesTrends: null,
    topProducts: null,
    who: mine,
    canSeeEveryone,
  }

  if (seesStock) {
    const levels = lines.map((l) => levelOf(l.quantity ?? 0, l.min_stock_level))
    view.availableStock = round(lines.reduce((sum, l) => sum + Math.max(l.quantity ?? 0, 0), 0), 3)
    view.healthyStock = levels.filter((l) => l === 'ok').length
    view.lowStock = levels.filter((l) => l === 'low').length
    view.outOfStock = levels.filter((l) => l === 'out').length
    view.stockAlerts = stockAlertsOf(lines, 5)
    if (seesCost) {
      const valueOf = (l: StockLine) => ((l.quantity ?? 0) * (l.avg_cost_paise ?? 0)) / 100
      view.stockValue = round(lines.reduce((sum, l) => sum + valueOf(l), 0), 2)
      const byCategory = new Map<string, number>()
      for (const l of lines) if (l.category_name) byCategory.set(l.category_name, (byCategory.get(l.category_name) ?? 0) + valueOf(l))
      view.stockValueByCategory = [...byCategory.entries()]
        .filter(([, value]) => value > 0)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([name, value]): CategoryValue => ({ name, value: round(value, 2) }))
    }
  }

  if (seesSales) {
    const monthStart = `${today.slice(0, 8)}01`
    const fyStart = `${Number(today.slice(5, 7)) >= 4 ? today.slice(0, 4) : Number(today.slice(0, 4)) - 1}-04-01`
    view.todaySales = await salesBetween(ctx, scope, today, tomorrow)
    view.weekSales = await salesBetween(ctx, scope, mondayOf(today), tomorrow)
    view.monthSales = await salesBetween(ctx, scope, monthStart, tomorrow)
    view.yearSales = await salesBetween(ctx, scope, fyStart, tomorrow)

    const sold = await linesBetween(ctx, scope, monthStart, tomorrow)
    if (seesCost) {
      const taxable = sold.reduce((sum, l) => sum + l.taxable, 0)
      const profit = taxable - sold.reduce((sum, l) => sum + l.cost, 0)
      view.monthGrossProfit = toRupees(profit)
      view.monthMargin = taxable === 0 ? null : round((profit / taxable) * 100, 1)
    }

    const daily: SalesPeriod[] = []
    for (let i = 13; i >= 0; i--) {
      const day = addDays(today, -i)
      daily.push({ start: day, label: label(day), ...(await salesBetween(ctx, scope, day, addDays(day, 1))) })
    }
    const weekly: SalesPeriod[] = []
    for (let i = 7; i >= 0; i--) {
      const monday = addDays(mondayOf(today), -7 * i)
      weekly.push({ start: monday, label: label(monday), ...(await salesBetween(ctx, scope, monday, addDays(monday, 7))) })
    }
    const monthly: SalesPeriod[] = []
    for (let i = 5; i >= 0; i--) {
      const first = addMonths(monthStart, -i)
      monthly.push({ start: first, label: MONTHS[Number(first.slice(5, 7)) - 1]!, ...(await salesBetween(ctx, scope, first, addMonths(first, 1))) })
    }
    view.salesTrends = { daily, weekly, monthly }

    const byId = new Map(lines.map((l) => [l.id, l]))
    const names = lines.length ? byId : new Map((await stockLines(ctx)).map((l) => [l.id, l]))
    view.topProducts = sold
      .sort((a, b) => b.total - a.total)
      .slice(0, 5)
      .map((s): TopProduct => {
        const p = names.get(s.product_id)
        return {
          productId: s.product_id,
          name: p?.name ?? '',
          sku: p?.sku ?? '',
          category: p?.category_name ?? null,
          quantity: round(s.quantity, 3),
          unitCode: p?.unit_code ?? '',
          sellingPrice: toRupees(p?.selling_paise ?? 0),
          amount: toRupees(s.total),
          available: seesStock ? round(p?.quantity ?? 0, 3) : 0,
          level: seesStock && p ? levelOf(p.quantity ?? 0, p.min_stock_level) : 'unknown',
        }
      })
  }

  if (seesDues) {
    const row = await ctx.db.getFirstAsync<{ total: number | null; n: number }>(
      `SELECT SUM(due_paise) AS total, COUNT(DISTINCT customer_id) AS n FROM invoices WHERE status = 'posted' AND due_paise > 0${scopeSql(scope).sql}`,
      ...scopeSql(scope).args,
    )
    view.customerDues = toRupees(row?.total ?? 0)
    view.customersWithDues = row?.n ?? 0
  }
  return view
}

// ---- The shop's reports page ----

export interface ShopReport {
  from: string
  to: string
  sales: { bills: number; total: number; taxable: number; cgst: number; sgst: number; igst: number; discount: number; cancelled: number } | null
  gst: { rate: number; taxable: number; cgst: number; sgst: number; igst: number }[] | null
  profit: { taxable: number; cost: number; profit: number; margin: number | null } | null
  received: { method: string; amount: number }[] | null
  topProducts: { name: string; quantity: number; unitCode: string; amount: number }[] | null
  lowStock: StockAlert[] | null
  stockValue: number | null
  dues: { customerId: string; name: string; phone: string | null; balance: number }[] | null
}

/** GET /shop/reports?from=&to=: sales, GST, profit, money received, best sellers, low stock and dues for a period. */
export async function shopReport(ctx: Ctx, params: URLSearchParams): Promise<ShopReport> {
  need(ctx, { permission: 'reports.view' })
  const today = localDate()
  const from = params.get('from') ?? `${today.slice(0, 8)}01`
  const to = params.get('to') ?? today
  const end = addDays(to, 1)
  const everyone = has(ctx, 'reports.all_users')
  const scope = scopeOf(ctx, everyone ? null : ctx.actor.user.id)
  const { sql: userFilter, args: userArgs } = scopeSql(scope)
  const report: ShopReport = { from, to, sales: null, gst: null, profit: null, received: null, topProducts: null, lowStock: null, stockValue: null, dues: null }

  if (featureOn(ctx, 'SALES') && has(ctx, 'sales.view')) {
    const bills = await ctx.db.getAllAsync<{ data: string; status: string }>(`SELECT data, status FROM invoices WHERE created_at >= ? AND created_at < ?${userFilter}`, startOf(from), startOf(end), ...userArgs)
    const posted = bills.filter((b) => b.status === 'posted').map((b) => JSON.parse(b.data) as InvoiceView)
    const sum = (pick: (v: InvoiceView) => number) => round(posted.reduce((total, v) => total + pick(v), 0), 2)
    report.sales = {
      bills: posted.length,
      total: sum((v) => v.grandTotal),
      taxable: sum((v) => v.taxableAmount),
      cgst: sum((v) => v.cgstAmount),
      sgst: sum((v) => v.sgstAmount),
      igst: sum((v) => v.igstAmount),
      discount: sum((v) => v.itemDiscountTotal + v.invoiceDiscount),
      cancelled: bills.length - posted.length,
    }
    if (featureOn(ctx, 'GST') && has(ctx, 'reports.gst.view')) {
      const byRate = new Map<number, { rate: number; taxable: number; cgst: number; sgst: number; igst: number }>()
      for (const v of posted) {
        for (const row of v.taxSummary) {
          const current = byRate.get(row.rate) ?? { rate: row.rate, taxable: 0, cgst: 0, sgst: 0, igst: 0 }
          current.taxable = round(current.taxable + row.taxable, 2)
          current.cgst = round(current.cgst + row.cgst, 2)
          current.sgst = round(current.sgst + row.sgst, 2)
          current.igst = round(current.igst + row.igst, 2)
          byRate.set(row.rate, current)
        }
      }
      report.gst = [...byRate.values()].sort((a, b) => a.rate - b.rate)
    }
    const sold = await linesBetween(ctx, scope, from, end)
    if (has(ctx, 'products.cost.view')) {
      const taxable = sold.reduce((total, l) => total + l.taxable, 0)
      const cost = sold.reduce((total, l) => total + l.cost, 0)
      report.profit = { taxable: toRupees(taxable), cost: toRupees(cost), profit: toRupees(taxable - cost), margin: taxable === 0 ? null : round(((taxable - cost) / taxable) * 100, 1) }
    }
    const products = new Map((await stockLines(ctx)).map((l) => [l.id, l]))
    report.topProducts = sold
      .sort((a, b) => b.total - a.total)
      .slice(0, 10)
      .map((s) => ({ name: products.get(s.product_id)?.name ?? '', quantity: round(s.quantity, 3), unitCode: products.get(s.product_id)?.unit_code ?? '', amount: toRupees(s.total) }))
    const received = await ctx.db.getAllAsync<{ name: string; total: number }>(
      `SELECT m.name, SUM(p.amount_paise) AS total FROM payments p JOIN payment_methods m ON m.id = p.method_id
        WHERE p.created_at >= ? AND p.created_at < ?${scopeSql(scope, 'p.').sql} GROUP BY m.id ORDER BY m.sort_order`,
      startOf(from), startOf(end), ...scopeSql(scope, 'p.').args,
    )
    report.received = received.map((r) => ({ method: r.name, amount: toRupees(r.total) }))
  }
  if (featureOn(ctx, 'INVENTORY') && has(ctx, 'inventory.view')) {
    const lines = await stockLines(ctx)
    report.lowStock = stockAlertsOf(lines, 50)
    if (has(ctx, 'products.cost.view')) report.stockValue = round(lines.reduce((total, l) => total + ((l.quantity ?? 0) * (l.avg_cost_paise ?? 0)) / 100, 0), 2)
  }
  if (featureOn(ctx, 'CUSTOMERS') && has(ctx, 'customers.view')) {
    // A staff phone's dues are the bills made on it; the owner's phone sees every due (design 11 §6).
    const rows = scope.phoneId === null
      ? await ctx.db.getAllAsync<{ id: string; name: string; phone: string | null; balance_paise: number }>('SELECT id, name, phone, balance_paise FROM customers WHERE balance_paise > 0 ORDER BY balance_paise DESC LIMIT 50')
      : await ctx.db.getAllAsync<{ id: string; name: string; phone: string | null; balance_paise: number }>(
          `SELECT c.id, c.name, c.phone, SUM(i.due_paise) AS balance_paise FROM invoices i JOIN customers c ON c.id = i.customer_id
            WHERE i.status = 'posted' AND i.due_paise > 0 AND i.phone_id = ? GROUP BY c.id ORDER BY balance_paise DESC LIMIT 50`,
          scope.phoneId,
        )
    report.dues = rows.map((c) => ({ customerId: c.id, name: c.name, phone: c.phone, balance: toRupees(c.balance_paise) }))
  }
  return report
}
