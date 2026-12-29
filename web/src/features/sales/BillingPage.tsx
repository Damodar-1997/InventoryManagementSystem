import {
  BillError,
  calculateBill,
  type BillingSetup,
  type BillResult,
  type CreateInvoiceRequest,
  type CustomerPick,
  type CustomerView,
  type InvoiceView,
  maxLineQuantity,
  type MessagingStatus,
  type SaleCategory,
  type SaleProduct,
  type Translate,
} from '@ims/shared'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, Minus, Plus, Printer, Search, ShoppingBag, Trash2, UserPlus, UserRound, X } from 'lucide-react'
import { type FormEvent, type KeyboardEvent, type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { EmptyState, PageHeader, QueryState, Spinner } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Checkbox, Field, Input, Select } from '@/components/ui/form'
import { useMeContext } from '@/lib/access'
import { api, errorMessage } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { ProductInitials } from '../products/ProductThumb'
import { fieldErrors, formatMoney, parseAmount } from '../products/queries'
import { useDebounced } from '../inventory/hooks'
import { formatQty, inventoryKeys, shortages } from '../inventory/queries'
import { InvoicePrint } from './InvoicePrint'
import { ShareBillButtons } from './ShareBill'
import { formatMobile, whatsAppNumber } from './share'
import { UpiQr } from './UpiQr'
import {
  balanceText,
  customerKeys,
  newTransactionId,
  type PrintFormat,
  salesKeys,
  savedPrintFormat,
  savePrintFormat,
  useBillingSetup,
  useInView,
  useProductThumbnail,
} from './queries'

export function BillingPage() {
  const t = useT()
  const setup = useBillingSetup()
  return (
    <div className="mx-auto max-w-[100rem]">
      <QueryState query={setup}>
        {(data) =>
          data.warehouses.length === 0 ? (
            <>
              <PageHeader title={t('Billing')} />
              <EmptyState>{t('You are not assigned to any branch, so you cannot bill yet. Ask the owner to assign you a branch in User Management.')}</EmptyState>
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

interface PaymentInput {
  amount: string
  reference: string
}

const number = (value: string) => {
  const parsed = parseAmount(value)
  return parsed === null || Number.isNaN(parsed) ? 0 : parsed
}

const defaultUnit = (product: SaleProduct) => product.units.find((u) => u.isDefault) ?? product.units[0]!

/**
 * What a quantity box keeps of what was typed: digits only, plus one decimal point (a comma counts as one) and at most
 * as many decimals as the unit allows (kg: 0.5). Letters and other signs never go in.
 */
function numericQuantity(typed: string, decimals: number): string {
  const digits = typed.replace(',', '.').replace(/[^\d.]/g, '')
  if (decimals <= 0) return digits.replace(/\./g, '')
  const point = digits.indexOf('.')
  if (point < 0) return digits
  return `${digits.slice(0, point)}.${digits.slice(point + 1).replace(/\./g, '').slice(0, decimals)}`
}

const shortcuts = 'Add products from the tiles, or: F2 search/scan · Enter add · +/− quantity · F4 customer · F6 discount · F8 pay · F12 save · Esc clear'

function Counter({ setup }: { setup: BillingSetup }) {
  const t = useT()
  const queryClient = useQueryClient()
  const searchRef = useRef<HTMLInputElement>(null)
  const customerRef = useRef<HTMLInputElement>(null)
  const discountRef = useRef<HTMLInputElement>(null)
  const cash = setup.paymentMethods.find((m) => m.methodType === 'cash')

  const [warehouseId, setWarehouseId] = useState((setup.warehouses.find((w) => w.isDefault) ?? setup.warehouses[0])!.id)
  const [lines, setLines] = useState<CartLine[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [customer, setCustomer] = useState<CustomerPick | null>(null)
  const [walkIn, setWalkIn] = useState({ name: '', phone: '', email: '' })
  const [useCredit, setUseCredit] = useState(true)
  const [billDiscount, setBillDiscount] = useState('')
  /** The overall discount is typed in rupees or as a percent of the bill (after item discounts). */
  const [discountMode, setDiscountMode] = useState<'amount' | 'percent'>('amount')
  const [enteredPayments, setPayments] = useState<Record<string, PaymentInput>>({})
  const [paying, setPaying] = useState(false)
  /** The first method (UPI, or cash when there is no UPI) was filled in by itself with the bill: it follows what is typed elsewhere. */
  const [autoFill, setAutoFill] = useState(false)
  /** The amount to pay when the payment amounts were last filled in: a changed bill starts the payment screen afresh. */
  const [paymentsFor, setPaymentsFor] = useState<number | null>(null)
  /** Card, bank transfer and other methods are folded under "Other payment options" until opened. */
  const [showOther, setShowOther] = useState(false)
  const { data: me } = useMeContext()
  const [txnId, setTxnId] = useState(newTransactionId)
  const [saved, setSaved] = useState<{ invoice: InvoiceView; change: number; email: string | null } | null>(null)
  const [printFormat, setPrintFormat] = useState<PrintFormat>(savedPrintFormat)
  const priceEditable = setup.canOverridePrice || setup.settings.allowPriceEdit
  // A quantity never goes above the stock (packages/shared stockLimit.ts).
  const [stockNote, setStockNote] = useState<string | null>(null)
  const maxFor = (all: CartLine[], line: { key: string | null; product: SaleProduct; unitId: string; batchId: string }) =>
    maxLineQuantity(
      line.product,
      { key: line.key, unitId: line.unitId, batchId: line.batchId || null },
      all.map((l) => ({ key: l.key, productId: l.product.id, unitId: l.unitId, batchId: l.batchId || null, quantity: number(l.quantity) })),
    )
  const stockText = (product: SaleProduct, unitId: string, max: number) =>
    max <= 0
      ? t('{name} is out of stock.', { name: product.name })
      : t('Only {qty} {unit} of {name} in stock.', { qty: formatQty(max, 3), unit: product.units.find((u) => u.unitId === unitId)?.code ?? '', name: product.name })

  // ---- Totals: the same calculation as the server (packages/shared bill.ts) ----
  const interstate = setup.chargeTax && !!customer?.stateCode && !!setup.sellerStateCode && customer.stateCode !== setup.sellerStateCode
  const bill = useMemo((): { result: BillResult | null; error: string | null; discount: number } => {
    if (lines.length === 0) return { result: null, error: null, discount: 0 }
    try {
      const input = {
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
        interstate,
        chargeTax: setup.chargeTax,
        roundOff: setup.settings.roundOff,
      }
      let discount = number(billDiscount)
      if (discountMode === 'percent') {
        if (discount < 0 || discount > 100) return { result: null, error: t('The overall discount must be between 0 and 100%.'), discount: 0 }
        const before = calculateBill({ ...input, invoiceDiscount: 0 })
        discount = Math.round((before.subtotal - before.itemDiscountTotal) * discount) / 100
      }
      return { result: calculateBill({ ...input, invoiceDiscount: discount }), error: null, discount }
    } catch (error) {
      return { result: null, error: error instanceof BillError ? error.message : t('Check the quantities and prices.'), discount: 0 }
    }
  }, [lines, billDiscount, discountMode, interstate, setup.chargeTax, setup.settings.roundOff, t])
  const total = bill.result?.grandTotal ?? 0

  // ---- Payments: cash handed over may be more than the bill (change); other methods are taken as entered ----
  const credit = customer && useCredit ? Math.min(customer.unusedCredit, total) : 0
  const toPay = round2(total - credit)
  // Amounts entered for an earlier amount to pay no longer count once the bill changed.
  const payments = paymentsFor !== null && paymentsFor !== toPay ? {} : enteredPayments
  const entered = setup.paymentMethods.map((m) => ({ method: m, amount: number(payments[m.id]?.amount ?? ''), reference: payments[m.id]?.reference ?? '' }))
  const nonCash = round2(entered.filter((p) => p.method.id !== cash?.id).reduce((sum, p) => sum + p.amount, 0))
  const cashGiven = entered.find((p) => p.method.id === cash?.id)?.amount ?? 0
  const cashApplied = Math.max(0, Math.min(cashGiven, round2(toPay - nonCash)))
  const change = round2(cashGiven - cashApplied)
  const nothingEntered = nonCash === 0 && cashGiven === 0
  // UPI first, then cash; card, bank transfer and the rest folded below until opened.
  const methodRank = (m: { methodType: string }) => (m.methodType === 'upi' ? 0 : m.methodType === 'cash' ? 1 : 2)
  const orderedMethods = [...setup.paymentMethods].sort((a, b) => methodRank(a) - methodRank(b))
  const otherMethods = orderedMethods.filter((m) => methodRank(m) === 2)
  // The method the bill amount goes into when the payment screen opens.
  const autoMethod = orderedMethods.find((m) => m.methodType === 'upi') ?? cash
  const amountOf = (id: string) => number(payments[id]?.amount ?? '')
  const otherPaid = round2(otherMethods.reduce((sum, m) => sum + number(payments[m.id]?.amount ?? ''), 0))
  const autoCash = nothingEntered && !customer && !!cash && total > 0
  const paid = autoCash ? total : round2(nonCash + cashApplied)
  const due = round2(toPay - paid)
  const problem =
    bill.error ??
    (lines.length > 0 && !customer && due > 0 ? t('Collect {amount} more, or choose a customer to sell on credit.', { amount: formatMoney(due) }) : null) ??
    (!customer && nonCash > total ? t('UPI, card and bank payments are more than the bill.') : null) ??
    (lines.length > 0 && customer && due > 0 && customer.creditAvailable === null
      ? t('{name} has no credit limit: collect {amount} more.', { name: customer.name, amount: formatMoney(due) })
      : null) ??
    (lines.length > 0 && customer && customer.creditAvailable !== null && due > customer.creditAvailable
      ? t("Over {name}'s credit limit: only {amount} more can go on credit.", { name: customer.name, amount: formatMoney(Math.max(0, customer.creditAvailable)) })
      : null)

  const nextBill = () => {
    setSaved(null)
    searchRef.current?.focus()
  }

  const printAfterSave = useRef(true)
  const save = useMutation({
    mutationFn: (request: CreateInvoiceRequest) => api.send<InvoiceView>('POST', '/api/v1/sales/invoices', request),
    onSuccess: (invoice, request) => {
      flushSync(() => {
        setSaved({ invoice, change: autoCash ? 0 : change, email: request.customerEmail ?? null })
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
    setWalkIn({ name: '', phone: '', email: '' })
    setUseCredit(true)
    setBillDiscount('')
    setDiscountMode('amount')
    setPayments({})
    setPaymentsFor(null)
    setAutoFill(false)
    setShowOther(false)
    setPaying(false)
    setStockNote(null)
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
      customerEmail: customer ? null : walkIn.email.trim() || null,
      lines: lines.map((line) => ({
        productId: line.product.id,
        unitId: line.unitId,
        batchId: line.batchId || null,
        quantity: number(line.quantity),
        unitPrice: line.price === null ? null : number(line.price),
        discountPercent: number(line.discount) || null,
      })),
      invoiceDiscount: bill.discount || null,
      payments: paymentLines,
      useCredit: !!customer && useCredit,
    })
  }

  /** One payment method's row on the payment screen: amount, Rest/Exact, cash notes, UPI QR, and a reference where the method needs one. */
  const paymentRow = (method: (typeof setup.paymentMethods)[number]) => {
    const value = payments[method.id] ?? { amount: '', reference: '' }
    const isCash = method.id === cash?.id
    const filledByItself = autoFill && autoMethod !== undefined && method.id !== autoMethod.id
    // What the other methods cover, leaving out the one filled in by itself (it only takes what is left).
    const othersCover = round2(
      orderedMethods.filter((m) => m.id !== method.id && !(autoFill && m.id === autoMethod?.id)).reduce((sum, m) => sum + amountOf(m.id), 0),
    )
    const set = (next: PaymentInput) => {
      if (method.id === autoMethod?.id) setAutoFill(false)
      if (filledByItself) {
        // The method filled in by itself keeps covering what is left.
        const left = round2(Math.max(0, toPay - othersCover - number(next.amount)))
        setPayments({ ...payments, [method.id]: next, [autoMethod.id]: { amount: left > 0 ? String(left) : '', reference: '' } })
      } else {
        setPayments({ ...payments, [method.id]: next })
      }
    }
    const rest = round2(Math.max(0, toPay - othersCover))
    if (method.methodType === 'upi' && method.id === autoMethod?.id) {
      // UPI has no amount box: it takes whatever cash, card and bank do not cover, shown as the QR code to scan.
      const upi = number(value.amount)
      return (
        <div key={method.id} className="grid grid-cols-[7rem_1fr] items-start gap-2" data-testid="upi-left" data-amount={upi}>
          <span className="pt-2 text-sm font-medium">{method.name}</span>
          {upi <= 0 ? (
            <p className="pt-2 text-sm text-muted-foreground">{t('Nothing left to pay by UPI.')}</p>
          ) : setup.settings.upiId ? (
            <UpiQr upiId={setup.settings.upiId} payeeName={setup.settings.upiPayeeName || me?.tenant?.displayName || setup.settings.upiId} amount={upi} />
          ) : (
            <p className="pt-2 text-sm">
              <span className="font-semibold tabular-nums">{formatMoney(upi)}</span>
              <span className="block text-xs text-muted-foreground">{t('To show a UPI QR code here, add your UPI ID in Business Settings → Billing.')}</span>
            </p>
          )}
        </div>
      )
    }
    return (
      <div key={method.id} className="space-y-1.5">
        <div className="grid grid-cols-[7rem_1fr_auto] items-center gap-2">
          <label htmlFor={`pay-${method.id}`} className="text-sm font-medium">
            {isCash ? t('Cash given') : method.name}
          </label>
          <Input
            id={`pay-${method.id}`}
            inputMode="decimal"
            className="h-10 text-right text-base"
            placeholder="0"
            value={value.amount}
            onChange={(e) => set({ ...value, amount: e.target.value })}
            onFocus={(e) => e.target.select()}
          />
          <Button variant="outline" onClick={() => set({ ...value, amount: rest > 0 ? String(rest) : '' })}>
            {isCash ? t('Exact') : t('Rest')}
          </Button>
        </div>
        {isCash && toPay > 0 && (
          <div className="ml-[7.5rem] flex flex-wrap gap-1.5" aria-label={t('Notes given')}>
            {cashNotes(rest).map((note) => (
              <Button key={note} variant="outline" size="sm" onClick={() => set({ ...value, amount: String(note) })}>
                {formatMoney(note).replace('.00', '')}
              </Button>
            ))}
          </div>
        )}
        {method.methodType === 'upi' &&
          number(value.amount) > 0 &&
          (setup.settings.upiId ? (
            <div className="ml-[7.5rem]">
              <UpiQr
                upiId={setup.settings.upiId}
                payeeName={setup.settings.upiPayeeName || me?.tenant?.displayName || setup.settings.upiId}
                amount={number(value.amount)}
              />
            </div>
          ) : (
            <p className="ml-[7.5rem] text-xs text-muted-foreground">
              {t('To show a UPI QR code here, add your UPI ID in Business Settings → Billing.')}
            </p>
          ))}
        {/* Only methods that must have a reference (set under payment methods) ask for one. */}
        {!isCash && method.requiresReference && number(value.amount) > 0 && (
          <Input
            aria-label={t('{method} reference', { method: method.name })}
            className="ml-[7.5rem] h-8 w-[calc(100%-7.5rem)]"
            placeholder={t('Reference number (needed)')}
            value={value.reference}
            onChange={(e) => set({ ...value, reference: e.target.value })}
          />
        )}
      </div>
    )
  }

  function openPayment() {
    if (lines.length === 0) return
    // Reopened for the same amount: keep what was entered. Otherwise (items, discount or customer changed) start afresh
    // with the whole new amount in UPI, so an old amount is never left behind.
    const same = paymentsFor === toPay && !nothingEntered
    setShowOther(same && otherPaid > 0)
    if (!same) {
      setPayments(autoMethod && toPay > 0 ? { [autoMethod.id]: { amount: String(toPay), reference: '' } } : {})
      setAutoFill(!!autoMethod && toPay > 0)
    }
    setPaymentsFor(toPay)
    setPaying(true)
  }

  function add(product: SaleProduct, unitId?: string | null) {
    const unit = product.units.find((u) => u.unitId === unitId) ?? defaultUnit(product)
    const existing = lines.find((l) => l.product.id === product.id && l.unitId === unit.unitId && l.price === null && !l.batchId)
    if (existing) {
      const next = round3(number(existing.quantity) + 1)
      const max = maxFor(lines, existing)
      setSelected(existing.key)
      if (next > max) {
        setStockNote(stockText(product, existing.unitId, max))
        return
      }
      setLines(lines.map((l) => (l === existing ? { ...l, quantity: String(next) } : l)))
      setStockNote(null)
      return
    }
    const max = maxFor(lines, { key: null, product, unitId: unit.unitId, batchId: '' })
    if (max <= 0) {
      setStockNote(stockText(product, unit.unitId, max))
      return
    }
    const key = crypto.randomUUID()
    // Less than one left (0.5 kg): the line starts with what is left.
    setLines([...lines, { key, product, unitId: unit.unitId, batchId: '', quantity: String(Math.min(1, max)), price: null, discount: '' }])
    setSelected(key)
    setStockNote(null)
  }

  const update = (key: string, change: Partial<CartLine>) => {
    const line = lines.find((l) => l.key === key)
    if (!line) return
    let next = { ...line, ...change }
    if (change.quantity !== undefined) {
      const unit = next.product.units.find((u) => u.unitId === next.unitId) ?? defaultUnit(next.product)
      next = { ...next, quantity: numericQuantity(change.quantity, unit.decimals) }
    }
    if ('quantity' in change || 'unitId' in change || 'batchId' in change) {
      const max = maxFor(lines, next)
      if (number(next.quantity) > max) {
        setStockNote(stockText(next.product, next.unitId, max))
        // No stock at all in the new unit or batch: keep the line as it was.
        if (max <= 0) return
        next = { ...next, quantity: String(max) }
      } else setStockNote(null)
    }
    setLines(lines.map((l) => (l.key === key ? next : l)))
  }
  const step = (key: string, by: number) => {
    const line = lines.find((l) => l.key === key)
    if (line) update(key, { quantity: String(Math.max(1, round3(number(line.quantity) + by))) })
  }
  const remove = (key: string) => {
    setLines((all) => all.filter((l) => l.key !== key))
    if (selected === key) setSelected(null)
  }

  // Each tile shows and sets the quantity of its product's first line in the order.
  const lineFor = useMemo(() => {
    const map = new Map<string, CartLine>()
    for (const line of lines) if (!map.has(line.product.id)) map.set(line.product.id, line)
    return map
  }, [lines])
  /** Whether one more of the product fits in the stock (the tile's + and Add). */
  const fitsOneMore = (product: SaleProduct) => {
    const line = lineFor.get(product.id)
    return line ? maxFor(lines, line) >= round3(number(line.quantity) + 1) : maxFor(lines, { key: null, product, unitId: defaultUnit(product).unitId, batchId: '' }) > 0
  }
  const tile: TileActions = {
    lineFor,
    fitsOneMore,
    add: (product) => add(product),
    step: (product, by) => {
      const line = lineFor.get(product.id)
      if (!line) {
        if (by > 0) add(product)
        return
      }
      const next = round3(number(line.quantity) + by)
      if (next <= 0) remove(line.key)
      else update(line.key, { quantity: String(next) })
      setSelected(line.key)
    },
    type: (product, value) => {
      const line = lineFor.get(product.id)
      if (!line) return
      update(line.key, { quantity: value })
      setSelected(line.key)
    },
    // Leaving the box empty or at 0 takes the product out of the order.
    settle: (product) => {
      const line = lineFor.get(product.id)
      if (line && number(line.quantity) <= 0) remove(line.key)
    },
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (saved) return
    const key = event.key
    if (key === 'F12' || (key === 'Enter' && (event.ctrlKey || event.metaKey))) {
      event.preventDefault()
      // A walk-in bill with nothing to sort out is saved straight away (paid in cash); otherwise payment opens first.
      if (paying || (!customer && !problem)) submit(true)
      else openPayment()
    } else if (paying) {
      return // The payment dialog handles everything else, Escape included.
    } else if (key === 'F2') focus(event, searchRef)
    else if (key === 'F4') focus(event, customerRef)
    else if (key === 'F6') focus(event, discountRef)
    else if (key === 'F8') {
      event.preventDefault()
      openPayment()
    } else if (key === 'Escape' && lines.length > 0 && !(event.target instanceof HTMLInputElement && event.target.value)) {
      event.preventDefault()
      if (window.confirm(t('Clear this bill?'))) clear()
    }
  }

  return (
    <div onKeyDown={onKeyDown} className="space-y-3">
      <PageHeader
        title={t('Billing')}
        description={t(shortcuts)}
        actions={
          <>
            {setup.warehouses.length > 1 && (
              <Select aria-label={t('Selling from')} value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} disabled={lines.length > 0}>
                {setup.warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.branchName} · {w.name}
                  </option>
                ))}
              </Select>
            )}
            <Badge variant={setup.chargeTax ? 'success' : 'neutral'}>{setup.chargeTax ? t('GST tax invoice') : t('Bill of supply')}</Badge>
          </>
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <ProductBrowser
          inputRef={searchRef}
          warehouseId={warehouseId}
          categories={setup.categories}
          tile={tile}
          onPick={add}
          onStepSelected={(by) => selected && step(selected, by)}
          hasLines={lines.length > 0}
        />

        <aside aria-label={t('Order')} className="flex flex-col rounded-xl border bg-card shadow-xs lg:sticky lg:top-0 lg:max-h-[calc(100vh-7.5rem)]">
          <div className="border-b p-3">
            <CustomerPicker inputRef={customerRef} setup={setup} customer={customer} walkIn={walkIn} onCustomer={setCustomer} />
          </div>
          <div className="flex items-center justify-between px-3 pt-3">
            <h2 className="font-semibold">{t('Order')}</h2>
            {lines.length > 0 && (
              <Button variant="ghost" size="sm" onClick={() => window.confirm(t('Clear this bill?')) && clear()}>
                {t('Clear')}
              </Button>
            )}
          </div>
          {stockNote && (
            <p role="status" className="px-3 pt-2 text-xs font-medium text-warning">
              {stockNote}
            </p>
          )}
          <div className="min-h-32 flex-1 overflow-y-auto p-3">
            <OrderLines
              lines={lines}
              bill={bill.result}
              selected={selected}
              priceEditable={priceEditable}
              errors={errors}
              onSelect={setSelected}
              onUpdate={update}
              onRemove={remove}
            />
          </div>
          <div className="space-y-2 border-t p-3 text-sm">
            <Row label={t(lines.length === 1 ? 'Subtotal ({n} item)' : 'Subtotal ({n} items)', { n: lines.length })}>{formatMoney(bill.result?.subtotal ?? 0)}</Row>
            {(bill.result?.itemDiscountTotal ?? 0) > 0 && <Row label={t('Item discounts')}>−{formatMoney(bill.result!.itemDiscountTotal)}</Row>}
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="bill-discount" className="text-muted-foreground">
                {t('Overall discount (F6)')}
              </label>
              <div className="flex items-center gap-1.5">
                <div role="radiogroup" aria-label={t('Overall discount in')} className="flex h-8 overflow-hidden rounded-md border text-xs font-medium">
                  {(['amount', 'percent'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      role="radio"
                      aria-checked={discountMode === mode}
                      aria-label={mode === 'amount' ? t('Rupees') : t('Percent')}
                      onClick={() => setDiscountMode(mode)}
                      className={cn(
                        'w-8 outline-none focus-visible:bg-muted',
                        discountMode === mode ? 'bg-primary text-primary-foreground' : 'bg-card hover:bg-muted',
                      )}
                    >
                      {mode === 'amount' ? '₹' : '%'}
                    </button>
                  ))}
                </div>
                <Input
                  id="bill-discount"
                  ref={discountRef}
                  inputMode="decimal"
                  className="h-8 w-28 text-right"
                  value={billDiscount}
                  onChange={(e) => setBillDiscount(e.target.value)}
                  placeholder="0"
                  aria-invalid={!!errors.invoiceDiscount}
                />
              </div>
            </div>
            {discountMode === 'percent' && bill.discount > 0 && <Row label={t('Overall discount')}>−{formatMoney(bill.discount)}</Row>}
            {errors.invoiceDiscount && <p className="text-xs text-danger">{errors.invoiceDiscount}</p>}
            {setup.chargeTax && bill.result && (
              <div className="text-xs text-muted-foreground">
                {t('{tax} on taxable {amount}', {
                  tax: interstate ? `IGST ${formatMoney(bill.result.igst)}` : `CGST ${formatMoney(bill.result.cgst)} · SGST ${formatMoney(bill.result.sgst)}`,
                  amount: formatMoney(bill.result.taxable),
                })}
              </div>
            )}
            {!setup.chargeTax && bill.result && (
              <p className="text-xs text-muted-foreground">{t('No GST on this bill: the business is not on regular GST (Business Settings → GST registration).')}</p>
            )}
            {(bill.result?.roundOff ?? 0) !== 0 && <Row label={t('Round off')}>{formatMoney(bill.result!.roundOff)}</Row>}
            {bill.error && <Alert>{bill.error}</Alert>}
            <Button className="h-14 w-full text-lg" disabled={lines.length === 0 || !!bill.error} onClick={openPayment}>
              {t('Pay')} <span className="tabular-nums" aria-live="polite">{formatMoney(total)}</span>
              <span className="text-sm font-normal opacity-80">(F8)</span>
            </Button>
            {save.error && !paying && <Alert variant="error">{saveError(save.error, lines, t)}</Alert>}
          </div>
        </aside>
      </div>

      {paying && (
        <Dialog
          open
          onClose={() => setPaying(false)}
          title={t('Payment')}
          className="max-w-xl"
          footer={
            <>
              <Select
                aria-label={t('Print on')}
                className="mr-auto w-auto"
                value={printFormat}
                onChange={(e) => {
                  const format = e.target.value as PrintFormat
                  setPrintFormat(format)
                  savePrintFormat(format)
                }}
              >
                <option value="thermal">{t('Receipt printer (80 mm)')}</option>
                <option value="a4">{t('A4 paper')}</option>
              </Select>
              <Button variant="outline" disabled={!!problem || save.isPending} onClick={() => submit(false)}>
                {t('Save only')}
              </Button>
              <Button disabled={!!problem || save.isPending} onClick={() => submit(true)}>
                <Printer aria-hidden /> {save.isPending ? t('Saving…') : t('Save & print (F12)')}
              </Button>
            </>
          }
        >
          <div className="flex items-baseline justify-between rounded-lg bg-muted px-4 py-3">
            <span className="text-sm text-muted-foreground">{credit > 0 ? t('To pay after advance') : t('To pay')}</span>
            <span className="text-3xl font-semibold tabular-nums">{formatMoney(toPay)}</span>
          </div>
          {customer && customer.unusedCredit > 0 && (
            <Checkbox
              checked={useCredit}
              onChange={(e) => setUseCredit(e.target.checked)}
              label={t("Use {name}'s advance ({amount} of {total})", {
                name: customer.name,
                amount: formatMoney(Math.min(customer.unusedCredit, total)),
                total: formatMoney(customer.unusedCredit),
              })}
            />
          )}
          <div className="space-y-3">
            {orderedMethods.filter((m) => methodRank(m) < 2).map(paymentRow)}
            {otherMethods.length > 0 && (
              <div className="rounded-lg border">
                <button
                  type="button"
                  aria-expanded={showOther}
                  aria-controls="other-payments"
                  onClick={() => setShowOther(!showOther)}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/40"
                >
                  <span>
                    {t('Other payment options')} <span className="font-normal text-muted-foreground">({otherMethods.map((m) => m.name).join(', ')})</span>
                  </span>
                  <span className="flex items-center gap-2">
                    {!showOther && otherPaid > 0 && <span className="tabular-nums">{formatMoney(otherPaid)}</span>}
                    <ChevronDown aria-hidden className={cn('size-4 transition-transform', showOther && 'rotate-180')} />
                  </span>
                </button>
                {showOther && (
                  <div id="other-payments" className="space-y-3 border-t p-3">
                    {otherMethods.map(paymentRow)}
                  </div>
                )}
              </div>
            )}
          </div>
          <div className="space-y-1 border-t pt-3 text-sm">
            {credit > 0 && <Row label={t('Advance used')}>{formatMoney(credit)}</Row>}
            {autoCash && <p className="text-xs text-muted-foreground">{t('No payment entered: the bill is saved as paid in cash.')}</p>}
            {change > 0 && (
              <div className="flex items-baseline justify-between">
                <span className="font-medium">{t('Change to return')}</span>
                <span className="text-2xl font-semibold text-success tabular-nums">{formatMoney(change)}</span>
              </div>
            )}
            {customer && due > 0 && <Row label={t('On credit')}>{formatMoney(due)}</Row>}
            {customer && due < 0 && <Row label={t('Kept as advance')}>{formatMoney(-due)}</Row>}
          </div>
          {!customer && (
            <div className="grid grid-cols-2 gap-2">
              <Input
                aria-label={t('Customer name on the bill (optional)')}
                placeholder={t('Name on the bill (optional)')}
                value={walkIn.name}
                onChange={(e) => setWalkIn({ ...walkIn, name: e.target.value })}
              />
              <Input
                aria-label={t('Customer mobile or WhatsApp (optional)')}
                placeholder={t('Mobile / WhatsApp (optional)')}
                inputMode="tel"
                value={walkIn.phone}
                onChange={(e) => setWalkIn({ ...walkIn, phone: e.target.value })}
              />
              <Input
                aria-label={t('Customer e-mail (optional)')}
                placeholder={t('E-mail for the bill (optional)')}
                type="email"
                className="col-span-2"
                value={walkIn.email}
                onChange={(e) => setWalkIn({ ...walkIn, email: e.target.value })}
              />
            </div>
          )}
          {problem && <Alert>{problem}</Alert>}
          {save.error && <Alert variant="error">{saveError(save.error, lines, t)}</Alert>}
        </Dialog>
      )}

      {saved && (
        <Dialog
          open
          onClose={nextBill}
          title={t('Saved {number}', { number: saved.invoice.invoiceNo })}
          description={
            saved.invoice.amountDue > 0
              ? t('{total} · {due} on credit', { total: formatMoney(saved.invoice.grandTotal), due: formatMoney(saved.invoice.amountDue) })
              : formatMoney(saved.invoice.grandTotal)
          }
          footer={
            <>
              <Button variant="outline" onClick={() => window.print()}>
                <Printer aria-hidden /> {t('Print again')}
              </Button>
              <ShareBillButtons invoice={saved.invoice} settings={setup.settings} messaging={setup.messaging} />
              <Button autoFocus onClick={nextBill}>
                {t('New bill (Enter)')}
              </Button>
            </>
          }
        >
          <SentNote invoice={saved.invoice} email={saved.email} messaging={setup.messaging} />
          {saved.change > 0 && (
            <p className="text-lg">
              {t('Return change:')} <span className="font-semibold">{formatMoney(saved.change)}</span>
            </p>
          )}
        </Dialog>
      )}
      {saved && <InvoicePrint invoice={saved.invoice} format={printFormat} />}
    </div>
  )
}

/** Search or scan at the top, category tabs, and a grid of product tiles to tap. */
interface TileActions {
  lineFor: Map<string, CartLine>
  fitsOneMore: (product: SaleProduct) => boolean
  add: (product: SaleProduct) => void
  step: (product: SaleProduct, by: number) => void
  type: (product: SaleProduct, value: string) => void
  settle: (product: SaleProduct) => void
}

function ProductBrowser({ inputRef, warehouseId, categories, tile, onPick, onStepSelected, hasLines }: {
  inputRef: RefObject<HTMLInputElement | null>
  warehouseId: string
  categories: SaleCategory[]
  tile: TileActions
  /** Search and scan: adds one (one more when it is already in the order). */
  onPick: (product: SaleProduct, unitId?: string | null) => void
  onStepSelected: (by: number) => void
  hasLines: boolean
}) {
  const t = useT()
  const queryClient = useQueryClient()
  const [term, setTerm] = useState('')
  const [category, setCategory] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const q = useDebounced(term.trim(), 150)
  const searching = q.length > 0
  const load = (params: Record<string, string>) => api.getJson<SaleProduct[]>(`/api/v1/sales/billing/products?${new URLSearchParams({ ...params, warehouseId })}`)
  const searchQuery = (text: string) => ({ queryKey: salesKeys.products(text, warehouseId), queryFn: () => load({ q: text }), staleTime: 30_000 })
  const products = useQuery({
    queryKey: searching ? salesKeys.products(q, warehouseId) : salesKeys.browse(category, warehouseId),
    queryFn: () => (searching ? load({ q }) : load(category ? { browse: 'true', categoryId: category } : { browse: 'true' })),
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  })
  const items = products.data ?? []

  const pick = (product: SaleProduct, unitId?: string | null) => {
    onPick(product, unitId)
    setMessage(null)
  }

  async function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if ((event.key === '+' || event.key === '-') && term === '' && hasLines) {
      event.preventDefault()
      onStepSelected(event.key === '+' ? 1 : -1)
    } else if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey) {
      event.preventDefault()
      const text = term.trim()
      if (!text) return
      // A scanner types the barcode and Enter faster than the debounce: look the exact text up now.
      const found = q === text && products.data && !products.isPlaceholderData ? products.data : await queryClient.fetchQuery(searchQuery(text))
      const scanned = found.find((p) => p.matchedBarcode)
      const choice = scanned ?? found[0]
      if (choice) {
        pick(choice, scanned?.matchedUnitId)
        setTerm('')
      } else setMessage(t('Nothing found for “{text}”.', { text }))
    }
  }

  return (
    <section aria-label={t('Products')} className="space-y-3">
      <div className="relative">
        <Search aria-hidden className="pointer-events-none absolute top-3.5 left-3.5 size-5 text-muted-foreground" />
        <Input
          ref={inputRef}
          autoFocus
          aria-label={t('Search or scan a product (F2)')}
          placeholder={t('Search a product, or scan its barcode (F2)')}
          className="h-12 rounded-xl pl-11 text-base"
          value={term}
          onChange={(e) => {
            setTerm(e.target.value)
            setMessage(null)
          }}
          onKeyDown={(e) => void onKeyDown(e)}
          autoComplete="off"
        />
        {term && (
          <Button variant="ghost" size="icon" aria-label={t('Clear search')} className="absolute top-1.5 right-1.5" onClick={() => setTerm('')}>
            <X aria-hidden />
          </Button>
        )}
      </div>
      {message && <p className="text-xs text-warning">{message}</p>}

      {categories.length > 0 && (
        <div role="group" aria-label={t('Categories')} className="flex gap-2 overflow-x-auto pb-1">
          <CategoryChip active={!searching && category === ''} onClick={() => { setCategory(''); setTerm('') }}>
            {t('All')}
          </CategoryChip>
          {categories.map((c) => (
            <CategoryChip key={c.id} active={!searching && category === c.id} onClick={() => { setCategory(c.id); setTerm('') }}>
              {c.name} <span className="opacity-60">{c.productCount}</span>
            </CategoryChip>
          ))}
        </div>
      )}

      {searching && <p className="text-sm text-muted-foreground">{t('Results for “{text}”', { text: q })}</p>}
      {products.isPending ? (
        <div className="flex justify-center py-16">
          <Spinner />
        </div>
      ) : products.error ? (
        <Alert variant="error">{errorMessage(products.error)}</Alert>
      ) : items.length === 0 ? (
        <EmptyState>{searching ? t('No product matches.') : t('No active products here yet. Add them under Products.')}</EmptyState>
      ) : (
        <div className={cn('grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5', products.isPlaceholderData && 'opacity-60')}>
          {items.map((product) => (
            <ProductTile
              key={product.id}
              product={product}
              line={tile.lineFor.get(product.id)}
              canAdd={tile.fitsOneMore(product)}
              onAdd={() => {
                tile.add(product)
                setMessage(null)
              }}
              onStep={(by) => tile.step(product, by)}
              onQuantity={(value) => tile.type(product, value)}
              onSettle={() => tile.settle(product)}
            />
          ))}
        </div>
      )}
    </section>
  )
}

function CategoryChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'h-10 shrink-0 rounded-full border px-4 text-sm font-medium whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
        active ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-muted',
      )}
    >
      {children}
    </button>
  )
}

function ProductTile({ product, line, canAdd, onAdd, onStep, onQuantity, onSettle }: {
  product: SaleProduct
  /** One more fits in the stock (otherwise + and Add are off). */
  canAdd: boolean
  /** The product's line in the order, if it is in it: the tile's quantity box drives it. */
  line: CartLine | undefined
  onAdd: () => void
  onStep: (by: number) => void
  onQuantity: (value: string) => void
  onSettle: () => void
}) {
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  const visible = useInView(ref)
  const image = useProductThumbnail(product.id, product.imageId, visible)
  const unit = defaultUnit(product)
  const out = product.available <= 0

  // Add turns into − quantity + (and back at zero), which removes the focused button. Put the focus on the button that
  // replaced it, so the counter's keys (F8, F12 …) keep working.
  const inOrder = !!line
  const addRef = useRef<HTMLButtonElement>(null)
  const plusRef = useRef<HTMLButtonElement>(null)
  const wasInOrder = useRef(inOrder)
  useEffect(() => {
    if (wasInOrder.current === inOrder) return
    wasInOrder.current = inOrder
    if (document.activeElement === null || document.activeElement === document.body) (inOrder ? plusRef : addRef).current?.focus()
  }, [inOrder])

  return (
    <div
      ref={ref}
      role="group"
      aria-label={t('{name}, {price} per {unit}', { name: product.name, price: formatMoney(unit.price), unit: unit.code })}
      className={cn('flex flex-col overflow-hidden rounded-xl border bg-card shadow-xs transition', line && 'border-primary ring-1 ring-primary')}
    >
      <div className="relative aspect-[4/3] w-full shrink-0 overflow-hidden bg-white">
        {image ? <img src={image} alt="" className="absolute inset-0 size-full object-contain p-2" /> : <ProductInitials name={product.name} className="text-3xl" />}
        {out && <span className="absolute bottom-2 left-2 rounded bg-danger px-1.5 py-0.5 text-xs font-medium text-danger-foreground">{t('Out of stock')}</span>}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-3">
        <span className="line-clamp-2 text-sm leading-snug font-medium">{product.name}</span>
        {(product.brand || product.model) && <span className="truncate text-xs text-muted-foreground">{[product.brand, product.model].filter(Boolean).join(' · ')}</span>}
        <span className="mt-auto flex items-baseline gap-1">
          <span className="text-base font-semibold tabular-nums">{formatMoney(unit.price)}</span>
          <span className="text-xs text-muted-foreground">/ {unit.code}</span>
        </span>
        {!out && <span className="text-xs text-muted-foreground">{t('{qty} in stock', { qty: formatQty(product.available, 3) })}</span>}
      </div>
      <div className="px-3 pb-3">
        {line ? (
          <div className="flex items-center gap-1.5">
            <Button variant="outline" size="icon" className="size-10 shrink-0" aria-label={t('One less {name}', { name: product.name })} onClick={() => onStep(-1)}>
              <Minus aria-hidden />
            </Button>
            <Input
              aria-label={t('Quantity of {name}', { name: product.name })}
              inputMode="decimal"
              className="h-10 min-w-0 flex-1 text-center text-base font-semibold"
              value={line.quantity}
              onChange={(e) => onQuantity(e.target.value)}
              onFocus={(e) => e.target.select()}
              onBlur={onSettle}
            />
            <Button ref={plusRef} variant="outline" size="icon" className="size-10 shrink-0" aria-label={t('One more {name}', { name: product.name })} disabled={!canAdd} onClick={() => onStep(1)}>
              <Plus aria-hidden />
            </Button>
          </div>
        ) : (
          <Button ref={addRef} className="h-10 w-full" aria-label={t('Add {name}', { name: product.name })} disabled={!canAdd} onClick={onAdd}>
            <Plus aria-hidden /> {t('Add')}
          </Button>
        )}
      </div>
    </div>
  )
}

function OrderLines({ lines, bill, selected, priceEditable, errors, onSelect, onUpdate, onRemove }: {
  lines: CartLine[]
  bill: BillResult | null
  selected: string | null
  priceEditable: boolean
  errors: Record<string, string>
  onSelect: (key: string | null) => void
  onUpdate: (key: string, change: Partial<CartLine>) => void
  onRemove: (key: string) => void
}) {
  const t = useT()
  if (lines.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 py-8 text-center text-sm text-muted-foreground">
        <ShoppingBag aria-hidden className="size-8" />
        {t('Press Add on a product, or scan its barcode.')}
      </div>
    )
  }
  return (
    <ul className="space-y-2">
      {lines.map((line, index) => {
        const unit = line.product.units.find((u) => u.unitId === line.unitId)!
        const price = line.price === null ? unit.price : number(line.price)
        const open = selected === line.key
        const error = Object.entries(errors).find(([field]) => field.startsWith(`lines[${index}]`))?.[1]
        return (
          <li key={line.key} className={cn('rounded-lg border p-2', open && 'border-primary bg-primary/5')}>
            <div className="flex items-start gap-2">
              <button type="button" className="min-w-0 flex-1 text-left" aria-expanded={open} onClick={() => onSelect(open ? null : line.key)}>
                <div className="truncate text-sm font-medium">{line.product.name}</div>
                <div className="text-xs text-muted-foreground">
                  {formatQty(number(line.quantity), 3)} × {formatMoney(price)} / {unit.code}
                  {number(line.discount) > 0 && ` · ${t('{n}% off', { n: line.discount })}`}
                  {line.batchId && ` · ${t('batch {number}', { number: line.product.batches.find((b) => b.id === line.batchId)?.batchNo ?? '' })}`}
                </div>
              </button>
              <span className="text-sm font-semibold tabular-nums">{bill ? formatMoney(bill.lines[index]?.lineTotal ?? 0) : '—'}</span>
              <Button variant="ghost" size="icon" className="-mt-1 -mr-1 size-8" aria-label={t('Remove {name}', { name: line.product.name })} onClick={() => onRemove(line.key)}>
                <Trash2 aria-hidden />
              </Button>
            </div>
            {open && (
              <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2.5 border-t pt-2 text-xs">
                {line.product.units.length > 1 && (
                  <label className="col-span-2 flex flex-col gap-1">
                    <span className="text-muted-foreground">{t('Unit')}</span>
                    <Select aria-label={t('Unit of {name}', { name: line.product.name })} className="h-9 py-0 text-sm" value={line.unitId} onChange={(e) => onUpdate(line.key, { unitId: e.target.value, price: null })}>
                      {line.product.units.map((u) => (
                        <option key={u.unitId} value={u.unitId}>
                          {u.code} · {formatMoney(u.price)}
                        </option>
                      ))}
                    </Select>
                  </label>
                )}
                <label className="flex flex-col gap-1">
                  <span className="text-muted-foreground">{t('Discount %')}</span>
                  <Input aria-label={t('Discount % of {name}', { name: line.product.name })} inputMode="decimal" className="h-9 py-0 text-right text-sm" value={line.discount} placeholder="0" onChange={(e) => onUpdate(line.key, { discount: e.target.value })} />
                </label>
                {priceEditable && (
                  <label className="flex flex-col gap-1">
                    <span className="text-muted-foreground">
                      {t('Price, ₹')}
                      {unit.mrp !== null && <span className="whitespace-nowrap"> {t('(MRP {amount})', { amount: formatMoney(unit.mrp) })}</span>}
                    </span>
                    <Input aria-label={t('Price of {name}', { name: line.product.name })} inputMode="decimal" className="mt-auto h-9 py-0 text-right text-sm" value={line.price ?? String(unit.price)} onChange={(e) => onUpdate(line.key, { price: e.target.value })} />
                  </label>
                )}
                {line.product.batches.length > 0 && (
                  <label className="col-span-2 flex flex-col gap-1">
                    <span className="text-muted-foreground">{t('Batch')}</span>
                    <Select aria-label={t('Batch of {name}', { name: line.product.name })} className="h-9 py-0 text-sm" value={line.batchId} onChange={(e) => onUpdate(line.key, { batchId: e.target.value })}>
                      <option value="">{t('Automatic: earliest expiry first, across batches')}</option>
                      {line.product.batches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.batchNo} · {formatQty(b.available, 3)}
                          {b.expiryDate ? ` · ${t('exp {date}', { date: b.expiryDate })}` : ''}
                        </option>
                      ))}
                    </Select>
                  </label>
                )}
                <div className="col-span-2 text-muted-foreground">
                  GST {line.product.gstRate}% · {t('{qty} in stock', { qty: formatQty(line.product.available, 3) })}
                </div>
              </div>
            )}
            {error && <div className="mt-1 text-xs text-danger">{error}</div>}
          </li>
        )
      })}
    </ul>
  )
}

function CustomerPicker({ inputRef, setup, customer, walkIn, onCustomer }: {
  inputRef: RefObject<HTMLInputElement | null>
  setup: BillingSetup
  customer: CustomerPick | null
  walkIn: { name: string; phone: string; email: string }
  onCustomer: (customer: CustomerPick | null) => void
}) {
  const t = useT()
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

  if (customer) {
    return (
      <div className="flex items-start justify-between gap-2 text-sm">
        <div>
          <div className="flex items-center gap-1 font-medium">
            <UserRound aria-hidden className="size-4" /> {customer.name}
          </div>
          <div className="text-xs text-muted-foreground">
            {customer.phone ?? t('No phone')} · {balanceText(customer.balance, formatMoney, t)}
            {customer.creditAvailable !== null && ` · ${t('credit left {amount}', { amount: formatMoney(customer.creditAvailable) })}`}
          </div>
        </div>
        <Button variant="ghost" size="icon" aria-label={t('Remove customer')} onClick={() => onCustomer(null)}>
          <X aria-hidden />
        </Button>
      </div>
    )
  }

  return (
    <div className="flex gap-2">
      <div className="relative flex-1">
        <Input
          ref={inputRef}
          aria-label={t('Customer (F4)')}
          placeholder={t('Walk-in · find customer (F4)')}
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
          <ul role="listbox" aria-label={t('Customers')} className="absolute z-20 mt-1 max-h-60 w-full overflow-auto rounded-md border bg-card shadow-lg">
            {found.data.length === 0 && <li className="px-3 py-2 text-xs text-muted-foreground">{t('No customer found.')}</li>}
            {found.data.map((c) => (
              <li key={c.id} role="option" aria-selected={false}>
                <button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-muted" onClick={() => choose(c)}>
                  <div className="font-medium">{c.name}</div>
                  <div className="text-xs text-muted-foreground">
                    {c.phone ?? ''} · {balanceText(c.balance, formatMoney, t)}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {setup.canManageCustomers && (
        <Button variant="outline" size="icon" aria-label={t('New customer')} onClick={() => setAdding(true)}>
          <UserPlus aria-hidden />
        </Button>
      )}
      {adding && (
        <QuickCustomerDialog
          initialName={walkIn.name || term}
          initialPhone={walkIn.phone}
          onClose={() => setAdding(false)}
          onCreated={(c) => {
            setAdding(false)
            choose({ id: c.id, name: c.name, phone: c.phone, gstin: c.gstin, stateCode: c.stateCode, balance: c.balance, creditAvailable: c.creditAvailable, unusedCredit: c.unusedCredit })
          }}
        />
      )}
    </div>
  )
}

function QuickCustomerDialog({ initialName, initialPhone, onClose, onCreated }: { initialName: string; initialPhone: string; onClose: () => void; onCreated: (customer: CustomerView) => void }) {
  const t = useT()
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
      title={t('New customer')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button type="submit" form="quick-customer" disabled={create.isPending}>
            {create.isPending ? t('Adding…') : t('Add and use')}
          </Button>
        </>
      }
    >
      <form id="quick-customer" onSubmit={submit} className="space-y-3" noValidate>
        <Field label={t('Name')} error={errors.name}>
          {(props) => <Input {...props} name="name" defaultValue={initialName} required autoFocus maxLength={200} />}
        </Field>
        <Field label={t('Phone')} error={errors.phone}>
          {(props) => <Input {...props} name="phone" defaultValue={initialPhone} inputMode="tel" />}
        </Field>
        <Field label={t('GSTIN (for a business)')} error={errors.gstin}>
          {(props) => <Input {...props} name="gstin" maxLength={15} className="uppercase" />}
        </Field>
        {create.error && Object.keys(errors).length === 0 && <Alert variant="error">{errorMessage(create.error)}</Alert>}
      </form>
    </Dialog>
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

/** Likely notes handed over for an amount: the next round figures above it. */
function cashNotes(amount: number): number[] {
  if (amount <= 0) return []
  const options = [10, 50, 100, 500, 2000].map((step) => Math.ceil(amount / step) * step).filter((n) => n > amount)
  return [...new Set(options)].slice(0, 4)
}

function focus(event: KeyboardEvent, ref: RefObject<HTMLInputElement | null>) {
  event.preventDefault()
  ref.current?.focus()
  ref.current?.select()
}

function saveError(error: unknown, lines: CartLine[], t: Translate): string {
  const short = shortages(error)
  if (short.length > 0) {
    const names = short.map((s) =>
      t('{name}: {available} in stock, {requested} on the bill', {
        name: lines.find((l) => l.product.id === s.productId)?.product.name ?? t('An item'),
        available: formatQty(s.available, 3),
        requested: formatQty(s.requested, 3),
      }),
    )
    return t('Not enough stock. {items}.', { items: names.join('; ') })
  }
  return errorMessage(error)
}

function round2(n: number) {
  return Math.round(n * 100) / 100
}

function round3(n: number) {
  return Math.round(n * 1000) / 1000
}

/** What goes to the customer by itself after this bill: WhatsApp to the bill's mobile, e-mail to the address entered. */
function SentNote({ invoice, email, messaging }: { invoice: InvoiceView; email: string | null; messaging: MessagingStatus | null | undefined }) {
  const t = useT()
  const mobile = whatsAppNumber(invoice.customerPhone)
  const toWhatsApp = messaging?.whatsAppBillsAutomatic && mobile ? formatMobile(mobile) : null
  const toEmail = messaging?.emailBillsAutomatic && email ? email : null
  if (!toWhatsApp && !toEmail) return null
  return (
    <p className="text-sm text-muted-foreground" data-testid="sent-note">
      {toWhatsApp && toEmail
        ? t('The bill is being sent on WhatsApp to {mobile} and by e-mail to {email}.', { mobile: toWhatsApp, email: toEmail })
        : toWhatsApp
          ? t('The bill is being sent on WhatsApp to {mobile}.', { mobile: toWhatsApp })
          : t('The bill is being sent by e-mail to {email}.', { email: toEmail! })}
    </p>
  )
}
