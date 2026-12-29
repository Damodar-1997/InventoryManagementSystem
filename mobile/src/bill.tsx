import { maxLineQuantity, type CustomerPick, type SaleProduct } from '@ims/shared'
import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { BillContext, type BillLine, type BillValue } from './billContext'
import { useT } from './i18n'
import { newTransactionId } from './session'
import { showToast } from './toastStore'

const refsOf = (lines: readonly BillLine[]) => lines.map((l) => ({ key: l.key, productId: l.product.id, unitId: l.unitId, quantity: l.quantity }))
const unitOf = (product: SaleProduct, unitId?: string | null) =>
  product.units.find((u) => u.unitId === unitId) ?? product.units.find((u) => u.isDefault) ?? product.units[0]

/**
 * The bill in progress, kept while the cashier moves between the bill, the scanner and the payment screen.
 *
 * A quantity never goes above the stock (packages/shared stockLimit.ts): adding, +, typing and the quantity box all stop
 * there and say so.
 */
export function BillProvider({ children }: { children: ReactNode }) {
  const t = useT()
  const [lines, setLines] = useState<BillLine[]>([])
  const [customer, setCustomer] = useState<CustomerPick | null>(null)
  const [walkIn, setWalkInState] = useState({ name: '', phone: '' })
  const [billDiscount, setBillDiscount] = useState(0)
  const [transactionId, setTransactionId] = useState(newTransactionId)
  const [warehouseId, setWarehouseId] = useState<string | null>(null)

  // A new bill gets a new transaction id; the warehouse stays as chosen.
  const clear = useCallback(() => {
    setLines([])
    setCustomer(null)
    setWalkInState({ name: '', phone: '' })
    setBillDiscount(0)
    setTransactionId(newTransactionId())
  }, [])

  const value = useMemo<BillValue>(() => {
    const maxOf = (all: readonly BillLine[], product: SaleProduct, key: string | null, unitId: string) =>
      maxLineQuantity(product, { key, unitId }, refsOf(all))
    const tooMuch = (product: SaleProduct, unitId: string, max: number) =>
      showToast(
        max <= 0
          ? t('{name} is out of stock.', { name: product.name })
          : t('Only {qty} {unit} of {name} in stock.', { qty: String(Number(max.toFixed(3))), unit: unitOf(product, unitId)?.code ?? '', name: product.name }),
        { tone: 'info' },
      )

    const add = (product: SaleProduct, unitId?: string | null, quantity = 1): boolean => {
      const unit = unitOf(product, unitId)
      if (!unit) return false
      const same = lines.find((l) => l.product.id === product.id && l.unitId === unit.unitId)
      const max = maxOf(lines, product, same?.key ?? null, unit.unitId)
      const have = same?.quantity ?? 0
      if (have >= max) {
        tooMuch(product, unit.unitId, max)
        return false
      }
      // The same sum again on the newest bill, so two quick taps never go over either.
      setLines((current) => {
        const line = current.find((l) => l.product.id === product.id && l.unitId === unit.unitId)
        const next = Math.min((line?.quantity ?? 0) + quantity, maxOf(current, product, line?.key ?? null, unit.unitId))
        if (next <= (line?.quantity ?? 0)) return current
        if (line) return current.map((l) => (l === line ? { ...l, quantity: next } : l))
        return [...current, { key: `${product.id}:${unit.unitId}:${Date.now()}`, product, unitId: unit.unitId, quantity: next, discountPercent: 0 }]
      })
      if (have + quantity > max) tooMuch(product, unit.unitId, max)
      return true
    }

    // Taking a product off the bill shows "Removed …" with Undo, which puts the line back where it was.
    const remove = (key: string) => {
      const index = lines.findIndex((l) => l.key === key)
      const line = lines[index]
      setLines((current) => current.filter((l) => l.key !== key))
      if (!line) return
      showToast(t('Removed {name}', { name: line.product.name }), {
        tone: 'info',
        undo: () => {
          const back = { ...line, quantity: line.quantity || line.was || 1 }
          setLines((current) => (current.some((l) => l.key === key) ? current : [...current.slice(0, index), back, ...current.slice(index)]))
        },
      })
    }

    const setQuantity = (key: string, quantity: number, typing = false) => {
      if (quantity <= 0 && typing) {
        setLines((current) => current.map((l) => (l.key === key ? { ...l, quantity: 0, was: l.quantity || l.was } : l)))
        return
      }
      if (quantity <= 0) return remove(key)
      const line = lines.find((l) => l.key === key)
      if (!line) return
      const max = maxOf(lines, line.product, key, line.unitId)
      if (quantity > max) {
        tooMuch(line.product, line.unitId, max)
        if (max <= 0) return
      }
      const next = Math.min(quantity, max)
      setLines((current) => current.map((l) => (l.key === key ? { ...l, quantity: Math.min(next, maxOf(current, l.product, key, l.unitId)) } : l)))
    }

    return {
      warehouseId,
      setWarehouseId,
      lines,
      customer,
      walkInName: walkIn.name,
      walkInPhone: walkIn.phone,
      billDiscount,
      transactionId,
      add,
      setQuantity,
      setDiscount: (key, percent) => setLines((current) => current.map((l) => (l.key === key ? { ...l, discountPercent: percent } : l))),
      remove,
      setCustomer,
      setWalkIn: (name, phone) => setWalkInState({ name, phone }),
      setBillDiscount,
      clear,
      discard: () => {
        const before = { lines, customer, walkIn, billDiscount }
        clear()
        showToast(t('Bill cleared'), {
          tone: 'info',
          undo: () => {
            setLines(before.lines)
            setCustomer(before.customer)
            setWalkInState(before.walkIn)
            setBillDiscount(before.billDiscount)
          },
        })
      },
    }
  }, [warehouseId, lines, customer, walkIn, billDiscount, transactionId, clear, t])
  return <BillContext.Provider value={value}>{children}</BillContext.Provider>
}
