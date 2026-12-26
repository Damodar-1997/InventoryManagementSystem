import {
  BillError,
  calculateBill,
  type BillingSetup,
  type BillResult,
  type CreateInvoiceRequest,
  type CustomerPick,
  type CustomerView,
  type InvoiceView,
  type PaymentMethodView,
  type SaleProduct,
} from '@ims/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Minus, Plus, Printer, Search, Trash2, UserPlus, UserRound, X } from 'lucide-react'
import { type FormEvent, type KeyboardEvent, type ReactNode, type RefObject, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { EmptyState, PageHeader, QueryState } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { Checkbox, Field, Input, Select } from '@/components/ui/form'
import { api, errorMessage } from '@/lib/api'
import { cn } from '@/lib/utils'
import { fieldErrors, formatMoney, parseAmount } from '../products/queries'
import { useDebounced } from '../inventory/hooks'
import { formatQty, inventoryKeys, shortages } from '../inventory/queries'
import { InvoicePrint } from './InvoicePrint'
import { balanceText, customerKeys, newTransactionId, type PrintFormat, salesKeys, savedPrintFormat, savePrintFormat, useBillingSetup } from './queries'

export function BillingPage() {
  const setup = useBillingSetup()
  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <QueryState query={setup}>
        {(data) =>
          data.warehouses.length === 0 ? (
            <>
              <PageHeader title="Billing" />
              <EmptyState>You are not assigned to any branch, so you cannot bill yet. Ask the owner to assign you a branch in User Management.</EmptyState>
            </>
          ) : (
            <Counter setup={data} />
          )
        }
      </QueryState>
    </div>
  )
}

interface CartLine {
  key: string
  product: SaleProduct
  unitId: string
  batchId: string
  quantity: string
  /** Null: the list price of the unit. */
  price: string | null
  discount: string
}

const number = (value: string) => {
  const parsed = parseAmount(value)
  return parsed === null || Number.isNaN(parsed) ? 0 : parsed
}

const shortcuts = 'F2 search · Enter add · +/− quantity · F4 customer · F6 discount · F8 payment · F12 save · Esc clear'

function Counter({ setup }: { setup: BillingSetup }) {
  const queryClient = useQueryClient()
  const searchRef = useRef<HTMLInputElement>(null)
  const customerRef = useRef<HTMLInputElement>(null)
  const discountRef = useRef<HTMLInputElement>(null)
  const firstPaymentRef = useRef<HTMLInputElement>(null)
  const cash = setup.paymentMethods.find((m) => m.methodType === 'cash')

  const [warehouseId, setWarehouseId] = useState((setup.warehouses.find((w) => w.isDefault) ?? setup.warehouses[0])!.id)
  const [lines, setLines] = useState<CartLine[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [customer, setCustomer] = useState<CustomerPick | null>(null)
  const [walkIn, setWalkIn] = useState({ name: '', phone: '' })
  const [useCredit, setUseCredit] = useState(true)
  const [billDiscount, setBillDiscount] = useState('')
  const [payments, setPayments] = useState<Record<string, { amount: string; reference: string }>>({})
  const [txnId, setTxnId] = useState(newTransactionId)
  const [saved, setSaved] = useState<{ invoice: InvoiceView; change: number } | null>(null)
  const [printFormat, setPrintFormat] = useState<PrintFormat>(savedPrintFormat)
  const warehouse = setup.warehouses.find((w) => w.id === warehouseId)!
  const priceEditable = setup.canOverridePrice || setup.settings.allowPriceEdit

  // ---- Totals: the same calculation as the server (packages/shared bill.ts) ----
  const interstate = setup.chargeTax && !!customer?.stateCode && !!setup.sellerStateCode && customer.stateCode !== setup.sellerStateCode
  const bill = useMemo((): { result: BillResult | null; error: string | null } => {
    if (lines.length === 0) return { result: null, error: null }
    try {
      const result = calculateBill({
        lines: lines.map((line) => {
          const unit = line.product.units.find((u) => u.unitId === line.unitId)!
          return {
            quantity: number(line.quantity),
            unitPrice: line.price === null ? unit.price : number(line.price),
            discountPercent: number(line.discount),
            discountAmount: null,
            gstRate: line.product.gstRate,
            priceIncludesTax: line.product.priceIncludesTax,
          }
        }),
        invoiceDiscount: number(billDiscount),
        interstate,
        chargeTax: setup.chargeTax,
        roundOff: setup.settings.roundOff,
      })
      return { result, error: null }
    } catch (error) {
      return { result: null, error: error instanceof BillError ? error.message : 'Check the quantities and prices.' }
    }
  }, [lines, billDiscount, interstate, setup.chargeTax, setup.settings.roundOff])
  const total = bill.result?.grandTotal ?? 0

  // ---- Payments: cash handed over may be more than the bill (change); other methods are taken as entered ----
  const credit = customer && useCredit ? Math.min(customer.unusedCredit, total) : 0
  const entered = setup.paymentMethods.map((m) => ({ method: m, amount: number(payments[m.id]?.amount ?? ''), reference: payments[m.id]?.reference ?? '' }))
  const nonCash = entered.filter((p) => p.method.id !== cash?.id).reduce((sum, p) => sum + p.amount, 0)
  const cashGiven = entered.find((p) => p.method.id === cash?.id)?.amount ?? 0
  const cashApplied = Math.max(0, Math.min(cashGiven, round2(total - credit - nonCash)))
  const change = round2(cashGiven - cashApplied)
  const nothingEntered = nonCash === 0 && cashGiven === 0
  const autoCash = nothingEntered && !customer && !!cash && total > 0
  const paid = autoCash ? total : round2(nonCash + cashApplied)
  const due = round2(total - credit - paid)
  const problem =
    bill.error ??
    (lines.length > 0 && !customer && due > 0 ? `Collect ${formatMoney(due)} more, or choose a customer to sell on credit.` : null) ??
    (!customer && nonCash > total ? 'UPI, card and bank payments are more than the bill.' : null) ??
    (lines.length > 0 && customer && due > 0 && customer.creditAvailable === null ? `${customer.name} has no credit limit: collect ${formatMoney(due)} more.` : null) ??
    (lines.length > 0 && customer && customer.creditAvailable !== null && due > customer.creditAvailable
      ? `Over ${customer.name}'s credit limit: only ${formatMoney(Math.max(0, customer.creditAvailable))} more can go on credit.`
      : null)

  const printAfterSave = useRef(true)
  const save = useMutation({
    mutationFn: (request: CreateInvoiceRequest) => api.send<InvoiceView>('POST', '/api/v1/sales/invoices', request),
    onSuccess: (invoice, request) => {
      flushSync(() => {
        setSaved({ invoice, change: autoCash ? 0 : change })
        clear()
      })
      void queryClient.invalidateQueries({ queryKey: inventoryKeys.all })
      void queryClient.invalidateQueries({ queryKey: salesKeys.all })
      if (request.customerId) void queryClient.invalidateQueries({ queryKey: customerKeys.all })
      if (printAfterSave.current) window.print()
    },
  })
  const errors = fieldErrors(save.error)

  function clear() {
    setLines([])
    setSelected(null)
    setCustomer(null)
    setWalkIn({ name: '', phone: '' })
    setUseCredit(true)
    setBillDiscount('')
    setPayments({})
    setTxnId(newTransactionId())
  }

  function submit(print: boolean) {
    if (save.isPending || lines.length === 0 || problem) return
    printAfterSave.current = print
    const paymentLines = autoCash
      ? [{ paymentMethodId: cash!.id, amount: total }]
      : entered
          .map((p) => ({ paymentMethodId: p.method.id, amount: p.method.id === cash?.id ? cashApplied : p.amount, reference: p.reference.trim() || null }))
          .filter((p) => p.amount > 0)
    save.mutate({
      clientTransactionId: txnId,
      warehouseId,
      customerId: customer?.id ?? null,
      customerName: customer ? null : walkIn.name.trim() || null,
      customerPhone: customer ? null : walkIn.phone.trim() || null,
      lines: lines.map((line) => ({
        productId: line.product.id,
        unitId: line.unitId,
        batchId: line.batchId || null,
        quantity: number(line.quantity),
        unitPrice: line.price === null ? null : number(line.price),
        discountPercent: number(line.discount) || null,
      })),
      invoiceDiscount: number(billDiscount) || null,
      payments: paymentLines,
      useCredit: !!customer && useCredit,
    })
  }

  function add(product: SaleProduct, unitId?: string | null) {
    const unit = product.units.find((u) => u.unitId === unitId) ?? product.units.find((u) => u.isDefault) ?? product.units[0]!
    const existing = lines.find((l) => l.product.id === product.id && l.unitId === unit.unitId && l.price === null && !l.batchId)
    if (existing) {
      setLines(lines.map((l) => (l === existing ? { ...l, quantity: String(number(l.quantity) + 1) } : l)))
      setSelected(existing.key)
      return
    }
    const key = crypto.randomUUID()
    setLines([...lines, { key, product, unitId: unit.unitId, batchId: '', quantity: '1', price: null, discount: '' }])
    setSelected(key)
  }

  const update = (key: string, change: Partial<CartLine>) => setLines((all) => all.map((l) => (l.key === key ? { ...l, ...change } : l)))
  const step = (key: string, by: number) =>
    setLines((all) => all.map((l) => (l.key === key ? { ...l, quantity: String(Math.max(1, round3(number(l.quantity) + by))) } : l)))

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (saved) return
    const key = event.key
    if (key === 'F2') focus(event, searchRef)
    else if (key === 'F4') focus(event, customerRef)
    else if (key === 'F6') focus(event, discountRef)
    else if (key === 'F8') {
      focus(event, firstPaymentRef)
      if (cash && nothingEntered && total > 0) setPayments({ [cash.id]: { amount: String(round2(total - credit)), reference: '' } })
    } else if (key === 'F12' || (key === 'Enter' && (event.ctrlKey || event.metaKey))) {
      event.preventDefault()
      submit(true)
    } else if (key === 'Escape' && lines.length > 0 && !(event.target instanceof HTMLInputElement && event.target.value)) {
      event.preventDefault()
      if (window.confirm('Clear this bill?')) clear()
    }
  }

  return (
    <div onKeyDown={onKeyDown} className="space-y-4">
      <PageHeader
        title="Billing"
        description={shortcuts}
        actions={
          <>
            {setup.warehouses.length > 1 && (
              <Select aria-label="Selling from" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} disabled={lines.length > 0}>
                {setup.warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.branchName} · {w.name}
                  </option>
                ))}
              </Select>
            )}
            <Badge variant={setup.chargeTax ? 'success' : 'neutral'}>{setup.chargeTax ? 'GST tax invoice' : 'Bill of supply'}</Badge>
          </>
        }
      />
      <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
        <div className="space-y-3">
          <ProductSearch
            inputRef={searchRef}
            warehouseId={warehouse.id}
            onPick={add}
            onStep={(by) => selected && step(selected, by)}
            hasLines={lines.length > 0}
          />
          <Cart
            lines={lines}
            bill={bill.result}
            selected={selected}
            priceEditable={priceEditable}
            errors={errors}
            onSelect={setSelected}
            onUpdate={update}
            onStep={step}
            onRemove={(key) => setLines((all) => all.filter((l) => l.key !== key))}
          />
        </div>
        <div className="space-y-3">
          <CustomerPanel
            inputRef={customerRef}
            setup={setup}
            customer={customer}
            walkIn={walkIn}
            useCredit={useCredit}
            onCustomer={setCustomer}
            onWalkIn={setWalkIn}
            onUseCredit={setUseCredit}
          />
          <Card>
            <CardContent className="space-y-2 pt-4 text-sm">
              <Row label="Items">{lines.length}</Row>
              <Row label="Subtotal">{formatMoney(bill.result?.subtotal ?? 0)}</Row>
              {(bill.result?.itemDiscountTotal ?? 0) > 0 && <Row label="Item discounts">−{formatMoney(bill.result!.itemDiscountTotal)}</Row>}
              <Field label="Bill discount (F6), ₹" error={errors.invoiceDiscount}>
                {(props) => <Input {...props} ref={discountRef} inputMode="decimal" value={billDiscount} onChange={(e) => setBillDiscount(e.target.value)} placeholder="0" />}
              </Field>
              {setup.chargeTax && bill.result && (
                <div className="text-xs text-muted-foreground">
                  {interstate ? `IGST ${formatMoney(bill.result.igst)}` : `CGST ${formatMoney(bill.result.cgst)} · SGST ${formatMoney(bill.result.sgst)}`} on taxable {formatMoney(bill.result.taxable)}
                </div>
              )}
              {(bill.result?.roundOff ?? 0) !== 0 && <Row label="Round off">{formatMoney(bill.result!.roundOff)}</Row>}
              <div className="flex items-baseline justify-between border-t pt-2">
                <span className="font-medium">Total</span>
                <span className="text-2xl font-semibold tabular-nums" aria-live="polite">
                  {formatMoney(total)}
                </span>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Payment (F8)</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {setup.paymentMethods.map((method, index) => (
                <PaymentRow
                  key={method.id}
                  method={method}
                  inputRef={index === 0 ? firstPaymentRef : undefined}
                  value={payments[method.id] ?? { amount: '', reference: '' }}
                  onChange={(value) => setPayments({ ...payments, [method.id]: value })}
                  onFill={() => setPayments({ ...payments, [method.id]: { amount: String(round2(Math.max(0, due + (number(payments[method.id]?.amount ?? '') || 0)))), reference: payments[method.id]?.reference ?? '' } })}
                />
              ))}
              {credit > 0 && <Row label="Customer credit used">{formatMoney(credit)}</Row>}
              {autoCash && lines.length > 0 && <p className="text-xs text-muted-foreground">No payment entered: the bill is saved as paid in cash.</p>}
              {change > 0 && (
                <Row label="Change to return">
                  <span className="font-semibold text-success">{formatMoney(change)}</span>
                </Row>
              )}
              {customer && due > 0 && <Row label="On credit">{formatMoney(due)}</Row>}
              {customer && due < 0 && <Row label="Kept as advance">{formatMoney(-due)}</Row>}
            </CardContent>
          </Card>
          {problem && lines.length > 0 && <Alert>{problem}</Alert>}
          {save.error && <Alert variant="error">{saveError(save.error, lines)}</Alert>}
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" disabled={lines.length === 0 || !!problem || save.isPending} onClick={() => submit(false)}>
              Save only
            </Button>
            <Button disabled={lines.length === 0 || !!problem || save.isPending} onClick={() => submit(true)}>
              <Printer aria-hidden /> {save.isPending ? 'Saving…' : 'Save & print (F12)'}
            </Button>
          </div>
          <Select
            aria-label="Print on"
            value={printFormat}
            onChange={(e) => {
              const format = e.target.value as PrintFormat
              setPrintFormat(format)
              savePrintFormat(format)
            }}
          >
            <option value="thermal">Print on receipt printer (80 mm)</option>
            <option value="a4">Print on A4 paper</option>
          </Select>
        </div>
      </div>
      {saved && (
        <Dialog
          open
          onClose={() => {
            setSaved(null)
            searchRef.current?.focus()
          }}
          title={`Saved ${saved.invoice.invoiceNo}`}
          description={`${formatMoney(saved.invoice.grandTotal)}${saved.invoice.amountDue > 0 ? ` · ${formatMoney(saved.invoice.amountDue)} on credit` : ''}`}
          footer={
            <>
              <Button variant="outline" onClick={() => window.print()}>
                <Printer aria-hidden /> Print again
              </Button>
              <Button
                autoFocus
                onClick={() => {
                  setSaved(null)
                  searchRef.current?.focus()
                }}
              >
                New bill (Enter)
              </Button>
            </>
          }
        >
          {saved.change > 0 && <p className="text-lg">Return change: <span className="font-semibold">{formatMoney(saved.change)}</span></p>}
        </Dialog>
      )}
      {saved && <InvoicePrint invoice={saved.invoice} format={printFormat} />}
    </div>
  )
}

function ProductSearch({ inputRef, warehouseId, onPick, onStep, hasLines }: {
  inputRef: RefObject<HTMLInputElement | null>
  warehouseId: string
  onPick: (product: SaleProduct, unitId?: string | null) => void
  onStep: (by: number) => void
  hasLines: boolean
}) {
  const queryClient = useQueryClient()
  const [term, setTerm] = useState('')
  const [highlight, setHighlight] = useState(0)
  const q = useDebounced(term.trim(), 150)
  const load = (text: string) => api.getJson<SaleProduct[]>(`/api/v1/sales/billing/products?q=${encodeURIComponent(text)}&warehouseId=${warehouseId}`)
  const fetchProducts = (text: string) => queryClient.fetchQuery({ queryKey: salesKeys.products(text, warehouseId), queryFn: () => load(text), staleTime: 30_000 })
  const results = useQuery({
    queryKey: salesKeys.products(q, warehouseId),
    queryFn: () => load(q),
    enabled: q.length >= 2,
    staleTime: 30_000,
  })
  const items = term.trim().length >= 2 && q === term.trim() ? (results.data ?? []) : []
  const [message, setMessage] = useState<string | null>(null)

  const pick = (product: SaleProduct, unitId?: string | null) => {
    onPick(product, unitId)
    setTerm('')
    setHighlight(0)
    setMessage(product.available <= 0 ? `${product.name} shows no stock here.` : null)
  }

  async function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setHighlight((h) => Math.max(0, Math.min(items.length - 1, h + (event.key === 'ArrowDown' ? 1 : -1))))
    } else if ((event.key === '+' || event.key === '-') && term === '' && hasLines) {
      event.preventDefault()
      onStep(event.key === '+' ? 1 : -1)
    } else if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey) {
      event.preventDefault()
      const text = term.trim()
      if (!text) return
      // A scanner types the barcode and Enter faster than the debounce: look the exact text up now.
      const found = q === text && items.length > 0 ? items : await fetchProducts(text)
      const scanned = found.find((p) => p.matchedBarcode)
      const choice = scanned ?? found[Math.min(highlight, found.length - 1)]
      if (choice) pick(choice, scanned?.matchedUnitId)
      else setMessage(`Nothing found for “${text}”.`)
    }
  }

  return (
    <div className="relative">
      <Search aria-hidden className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
      <Input
        ref={inputRef}
        autoFocus
        aria-label="Search or scan a product (F2)"
        placeholder="Scan a barcode, or type a name or SKU (F2)"
        className="pl-9 text-base"
        value={term}
        onChange={(e) => {
          setTerm(e.target.value)
          setHighlight(0)
          setMessage(null)
        }}
        onKeyDown={(e) => void onKeyDown(e)}
        autoComplete="off"
      />
      {message && <p className="mt-1 text-xs text-warning">{message}</p>}
      {items.length > 0 && (
        <ul role="listbox" aria-label="Products" className="absolute z-20 mt-1 max-h-80 w-full overflow-auto rounded-md border bg-card shadow-lg">
          {items.map((product, index) => {
            const unit = product.units.find((u) => u.isDefault) ?? product.units[0]!
            return (
              <li key={product.id} role="option" aria-selected={index === highlight}>
                <button
                  type="button"
                  className={cn('flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm', index === highlight ? 'bg-muted' : 'hover:bg-muted')}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(product)}
                >
                  <span>
                    <span className="font-medium">{product.name}</span>
                    <span className="ml-2 font-mono text-xs text-muted-foreground">{product.sku}</span>
                  </span>
                  <span className="text-right text-xs">
                    <span className="block font-medium tabular-nums">{formatMoney(unit.price)} / {unit.code}</span>
                    <span className={cn('tabular-nums', product.available <= 0 ? 'text-danger' : 'text-muted-foreground')}>{formatQty(product.available, 3)} in stock</span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

function Cart({ lines, bill, selected, priceEditable, errors, onSelect, onUpdate, onStep, onRemove }: {
  lines: CartLine[]
  bill: BillResult | null
  selected: string | null
  priceEditable: boolean
  errors: Record<string, string>
  onSelect: (key: string) => void
  onUpdate: (key: string, change: Partial<CartLine>) => void
  onStep: (key: string, by: number) => void
  onRemove: (key: string) => void
}) {
  if (lines.length === 0) return <EmptyState>Scan or search a product to start the bill.</EmptyState>
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full text-sm">
        <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
          <tr>
            <th className="px-2 py-2">Item</th>
            <th className="px-2">Qty</th>
            <th className="px-2">Unit</th>
            <th className="px-2 text-right">Price</th>
            <th className="px-2 text-right">Disc. %</th>
            <th className="px-2 text-right">Amount</th>
            <th className="px-2" />
          </tr>
        </thead>
        <tbody>
          {lines.map((line, index) => {
            const unit = line.product.units.find((u) => u.unitId === line.unitId)!
            const error = Object.entries(errors).find(([field]) => field.startsWith(`lines[${index}]`))?.[1]
            return (
              <tr key={line.key} onFocus={() => onSelect(line.key)} onClick={() => onSelect(line.key)} className={cn('border-t align-top', selected === line.key && 'bg-primary/5')}>
                <td className="px-2 py-2">
                  <div className="font-medium">{line.product.name}</div>
                  <div className="text-xs text-muted-foreground">
                    GST {line.product.gstRate}% · {formatQty(line.product.available, 3)} in stock
                  </div>
                  {line.product.batches.length > 0 && (
                    <Select aria-label={`Batch of ${line.product.name}`} className="mt-1 h-7 text-xs" value={line.batchId} onChange={(e) => onUpdate(line.key, { batchId: e.target.value })}>
                      <option value="">First expiry first (automatic)</option>
                      {line.product.batches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.batchNo} · {formatQty(b.available, 3)}{b.expiryDate ? ` · exp ${b.expiryDate}` : ''}
                        </option>
                      ))}
                    </Select>
                  )}
                  {error && <div className="mt-1 text-xs text-danger">{error}</div>}
                </td>
                <td className="px-2 py-2">
                  <div className="flex items-center gap-1">
                    <Button variant="ghost" size="icon" aria-label="One less" onClick={() => onStep(line.key, -1)}>
                      <Minus aria-hidden />
                    </Button>
                    <Input aria-label={`Quantity of ${line.product.name}`} inputMode="decimal" className="h-8 w-16 text-right" value={line.quantity} onChange={(e) => onUpdate(line.key, { quantity: e.target.value })} />
                    <Button variant="ghost" size="icon" aria-label="One more" onClick={() => onStep(line.key, 1)}>
                      <Plus aria-hidden />
                    </Button>
                  </div>
                </td>
                <td className="px-2 py-2">
                  {line.product.units.length > 1 ? (
                    <Select aria-label={`Unit of ${line.product.name}`} className="h-8" value={line.unitId} onChange={(e) => onUpdate(line.key, { unitId: e.target.value, price: null })}>
                      {line.product.units.map((u) => (
                        <option key={u.unitId} value={u.unitId}>
                          {u.code}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <span className="text-xs">{unit.code}</span>
                  )}
                </td>
                <td className="px-2 py-2 text-right">
                  {priceEditable ? (
                    <Input aria-label={`Price of ${line.product.name}`} inputMode="decimal" className="h-8 w-24 text-right" value={line.price ?? String(unit.price)} onChange={(e) => onUpdate(line.key, { price: e.target.value })} />
                  ) : (
                    <span className="tabular-nums">{formatMoney(unit.price)}</span>
                  )}
                  {unit.mrp !== null && <div className="text-xs text-muted-foreground">MRP {formatMoney(unit.mrp)}</div>}
                </td>
                <td className="px-2 py-2 text-right">
                  <Input aria-label={`Discount % of ${line.product.name}`} inputMode="decimal" className="h-8 w-16 text-right" value={line.discount} placeholder="0" onChange={(e) => onUpdate(line.key, { discount: e.target.value })} />
                </td>
                <td className="px-2 py-2 text-right font-medium tabular-nums">{bill ? formatMoney(bill.lines[index]?.lineTotal ?? 0) : '—'}</td>
                <td className="px-2 py-2">
                  <Button variant="ghost" size="icon" aria-label={`Remove ${line.product.name}`} onClick={() => onRemove(line.key)}>
                    <Trash2 aria-hidden />
                  </Button>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function CustomerPanel({ inputRef, setup, customer, walkIn, useCredit, onCustomer, onWalkIn, onUseCredit }: {
  inputRef: RefObject<HTMLInputElement | null>
  setup: BillingSetup
  customer: CustomerPick | null
  walkIn: { name: string; phone: string }
  useCredit: boolean
  onCustomer: (customer: CustomerPick | null) => void
  onWalkIn: (value: { name: string; phone: string }) => void
  onUseCredit: (value: boolean) => void
}) {
  const [term, setTerm] = useState('')
  const [adding, setAdding] = useState(false)
  const q = useDebounced(term.trim(), 200)
  const found = useQuery({
    queryKey: customerKeys.lookup(q),
    queryFn: () => api.getJson<CustomerPick[]>(`/api/v1/customers/lookup?q=${encodeURIComponent(q)}`),
    enabled: q.length >= 2,
  })
  const choose = (pick: CustomerPick) => {
    onCustomer(pick)
    setTerm('')
  }

  return (
    <Card>
      <CardContent className="space-y-2 pt-4 text-sm">
        {customer ? (
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-1 font-medium">
                <UserRound aria-hidden className="size-4" /> {customer.name}
              </div>
              <div className="text-xs text-muted-foreground">
                {customer.phone ?? 'No phone'} · {balanceText(customer.balance, formatMoney)}
                {customer.creditAvailable !== null && ` · credit left ${formatMoney(customer.creditAvailable)}`}
              </div>
              {customer.unusedCredit > 0 && <Checkbox className="mt-1" checked={useCredit} onChange={(e) => onUseCredit(e.target.checked)} label={`Use their advance of ${formatMoney(customer.unusedCredit)}`} />}
            </div>
            <Button variant="ghost" size="icon" aria-label="Remove customer" onClick={() => onCustomer(null)}>
              <X aria-hidden />
            </Button>
          </div>
        ) : (
          <>
            <div className="relative">
              <Input
                ref={inputRef}
                aria-label="Customer (F4)"
                placeholder="Customer: name or phone (F4)"
                value={term}
                onChange={(e) => setTerm(e.target.value)}
                onKeyDown={(e) => {
                  const first = found.data?.[0]
                  if (e.key === 'Enter' && first) {
                    e.preventDefault()
                    choose(first)
                  }
                }}
                autoComplete="off"
              />
              {q.length >= 2 && found.data && (
                <ul role="listbox" aria-label="Customers" className="absolute z-20 mt-1 max-h-60 w-full overflow-auto rounded-md border bg-card shadow-lg">
                  {found.data.length === 0 && <li className="px-3 py-2 text-xs text-muted-foreground">No customer found.</li>}
                  {found.data.map((c) => (
                    <li key={c.id} role="option" aria-selected={false}>
                      <button type="button" className="w-full px-3 py-2 text-left hover:bg-muted" onClick={() => choose(c)}>
                        <div className="font-medium">{c.name}</div>
                        <div className="text-xs text-muted-foreground">
                          {c.phone ?? ''} · {balanceText(c.balance, formatMoney)}
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Input aria-label="Walk-in name (optional)" placeholder="Walk-in name" value={walkIn.name} onChange={(e) => onWalkIn({ ...walkIn, name: e.target.value })} />
              <Input aria-label="Walk-in phone (optional)" placeholder="Phone" inputMode="tel" value={walkIn.phone} onChange={(e) => onWalkIn({ ...walkIn, phone: e.target.value })} />
            </div>
            {setup.canManageCustomers && (
              <Button variant="ghost" size="sm" onClick={() => setAdding(true)}>
                <UserPlus aria-hidden /> New customer
              </Button>
            )}
          </>
        )}
      </CardContent>
      {adding && (
        <QuickCustomerDialog
          initialName={walkIn.name}
          initialPhone={walkIn.phone}
          onClose={() => setAdding(false)}
          onCreated={(c) => {
            setAdding(false)
            onCustomer({ id: c.id, name: c.name, phone: c.phone, gstin: c.gstin, stateCode: c.stateCode, balance: c.balance, creditAvailable: c.creditAvailable, unusedCredit: c.unusedCredit })
          }}
        />
      )}
    </Card>
  )
}

function QuickCustomerDialog({ initialName, initialPhone, onClose, onCreated }: { initialName: string; initialPhone: string; onClose: () => void; onCreated: (customer: CustomerView) => void }) {
  const queryClient = useQueryClient()
  const create = useMutation({
    mutationFn: (body: object) => api.send<CustomerView>('POST', '/api/v1/customers', body),
    onSuccess: (customer) => {
      void queryClient.invalidateQueries({ queryKey: customerKeys.all })
      onCreated(customer)
    },
  })
  const errors = fieldErrors(create.error)
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    event.stopPropagation()
    const form = new FormData(event.currentTarget)
    create.mutate({ name: String(form.get('name') ?? ''), phone: String(form.get('phone') ?? '') || null, gstin: String(form.get('gstin') ?? '') || null })
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title="New customer"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="quick-customer" disabled={create.isPending}>
            {create.isPending ? 'Adding…' : 'Add and use'}
          </Button>
        </>
      }
    >
      <form id="quick-customer" onSubmit={submit} className="space-y-3" noValidate>
        <Field label="Name" error={errors.name}>
          {(props) => <Input {...props} name="name" defaultValue={initialName} required autoFocus maxLength={200} />}
        </Field>
        <Field label="Phone" error={errors.phone}>
          {(props) => <Input {...props} name="phone" defaultValue={initialPhone} inputMode="tel" />}
        </Field>
        <Field label="GSTIN (for a business)" error={errors.gstin}>
          {(props) => <Input {...props} name="gstin" maxLength={15} className="uppercase" />}
        </Field>
        {create.error && Object.keys(errors).length === 0 && <Alert variant="error">{errorMessage(create.error)}</Alert>}
      </form>
    </Dialog>
  )
}

function PaymentRow({ method, inputRef, value, onChange, onFill }: {
  method: PaymentMethodView
  inputRef?: RefObject<HTMLInputElement | null>
  value: { amount: string; reference: string }
  onChange: (value: { amount: string; reference: string }) => void
  onFill: () => void
}) {
  const cash = method.methodType === 'cash'
  return (
    <div className="grid grid-cols-[5.5rem_1fr_auto] items-center gap-2">
      <span>{cash ? 'Cash given' : method.name}</span>
      <div className="flex gap-1">
        <Input ref={inputRef} aria-label={cash ? 'Cash given' : `${method.name} amount`} inputMode="decimal" className="h-8 text-right" placeholder="0" value={value.amount} onChange={(e) => onChange({ ...value, amount: e.target.value })} />
        {!cash && value.amount && (
          <Input aria-label={`${method.name} reference`} className="h-8" placeholder={method.requiresReference ? 'Reference (needed)' : 'Ref.'} value={value.reference} onChange={(e) => onChange({ ...value, reference: e.target.value })} />
        )}
      </div>
      <Button variant="ghost" size="sm" onClick={onFill}>
        Full
      </Button>
    </div>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-2">
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular-nums">{children}</span>
    </div>
  )
}

function focus(event: KeyboardEvent, ref: RefObject<HTMLInputElement | null>) {
  event.preventDefault()
  ref.current?.focus()
  ref.current?.select()
}

function saveError(error: unknown, lines: CartLine[]): string {
  const short = shortages(error)
  if (short.length > 0) {
    const names = short.map((s) => `${lines.find((l) => l.product.id === s.productId)?.product.name ?? 'An item'}: ${formatQty(s.available, 3)} in stock, ${formatQty(s.requested, 3)} on the bill`)
    return names.length > 0 ? `Not enough stock. ${names.join('; ')}.` : errorMessage(error)
  }
  return errorMessage(error)
}

function round2(n: number) {
  return Math.round(n * 100) / 100
}

function round3(n: number) {
  return Math.round(n * 1000) / 1000
}
