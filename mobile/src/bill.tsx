import type { CustomerPick, SaleProduct } from '@ims/shared'
import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { BillContext, type BillLine, type BillValue } from './billContext'
import { newTransactionId } from './session'

/** The bill in progress, kept while the cashier moves between the bill, the scanner and the payment screen. */
export function BillProvider({ children }: { children: ReactNode }) {
  const [lines, setLines] = useState<BillLine[]>([])
  const [customer, setCustomer] = useState<CustomerPick | null>(null)
  const [walkIn, setWalkInState] = useState({ name: '', phone: '' })
  const [billDiscount, setBillDiscount] = useState(0)
  const [transactionId, setTransactionId] = useState(newTransactionId)
  const [warehouseId, setWarehouseId] = useState<string | null>(null)

  const add = useCallback((product: SaleProduct, unitId?: string | null, quantity = 1) => {
    const unit = product.units.find((u) => u.unitId === unitId) ?? product.units.find((u) => u.isDefault) ?? product.units[0]
    if (!unit) return
    setLines((current) => {
      const same = current.find((l) => l.product.id === product.id && l.unitId === unit.unitId)
      if (same) return current.map((l) => (l === same ? { ...l, quantity: l.quantity + quantity } : l))
      return [...current, { key: `${product.id}:${unit.unitId}:${Date.now()}`, product, unitId: unit.unitId, quantity, discountPercent: 0 }]
    })
  }, [])

  // A new bill gets a new transaction id; the warehouse stays as chosen.
  const clear = useCallback(() => {
    setLines([])
    setCustomer(null)
    setWalkInState({ name: '', phone: '' })
    setBillDiscount(0)
    setTransactionId(newTransactionId())
  }, [])

  const value = useMemo<BillValue>(
    () => ({
      warehouseId,
      setWarehouseId,
      lines,
      customer,
      walkInName: walkIn.name,
      walkInPhone: walkIn.phone,
      billDiscount,
      transactionId,
      add,
      setQuantity: (key, quantity) =>
        setLines((current) => (quantity <= 0 ? current.filter((l) => l.key !== key) : current.map((l) => (l.key === key ? { ...l, quantity } : l)))),
      setDiscount: (key, percent) => setLines((current) => current.map((l) => (l.key === key ? { ...l, discountPercent: percent } : l))),
      remove: (key) => setLines((current) => current.filter((l) => l.key !== key)),
      setCustomer,
      setWalkIn: (name, phone) => setWalkInState({ name, phone }),
      setBillDiscount,
      clear,
    }),
    [warehouseId, lines, customer, walkIn, billDiscount, transactionId, add, clear],
  )
  return <BillContext.Provider value={value}>{children}</BillContext.Provider>
}
