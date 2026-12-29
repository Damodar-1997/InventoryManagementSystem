import { BillError, calculateBill, type BillResult, type BillingSetup, type CustomerPick, type SaleProduct } from '@ims/shared'
import { createContext, useContext, useMemo } from 'react'

/** One line of the bill being made. */
export interface BillLine {
  key: string
  product: SaleProduct
  unitId: string
  /** 0 only while the quantity box is cleared during typing; such a line is left out of the totals and the count. */
  quantity: number
  discountPercent: number
  /** The quantity before the box was cleared, so Undo after removing it puts that back. */
  was?: number
}

export interface BillValue {
  /** The warehouse the goods leave from; null until the billing setup chose the default one. */
  warehouseId: string | null
  setWarehouseId: (id: string) => void
  lines: BillLine[]
  customer: CustomerPick | null
  walkInName: string
  walkInPhone: string
  /** Amount off the whole bill. */
  billDiscount: number
  /** Sent with the bill so a retry after a network error is saved once (docs/design/04 §3). */
  transactionId: string
  /**
   * Adds `quantity` (default 1) of the product, to its line in that unit if there is one, as far as the stock goes.
   * False when nothing could be added (no stock left); a short message then says why.
   */
  add: (product: SaleProduct, unitId?: string | null, quantity?: number) => boolean
  /** 0 removes the line, unless `typing`: then it stays at 0 until the person leaves the box. */
  setQuantity: (key: string, quantity: number, typing?: boolean) => void
  setDiscount: (key: string, percent: number) => void
  remove: (key: string) => void
  setCustomer: (customer: CustomerPick | null) => void
  setWalkIn: (name: string, phone: string) => void
  setBillDiscount: (amount: number) => void
  /** Starts a new bill (after one is saved). */
  clear: () => void
  /** The cashier throws the bill away: cleared at once, with Undo for a few seconds. */
  discard: () => void
}

export const BillContext = createContext<BillValue | null>(null)

export function useBill(): BillValue {
  const value = useContext(BillContext)
  if (!value) throw new Error('useBill must be used inside BillProvider')
  return value
}

/** The bill's totals, with the same GST maths as the server (packages/shared bill.ts). */
export function useBillTotals(setup: BillingSetup | undefined): { result: BillResult | null; error: string | null } {
  const { lines: all, customer, billDiscount } = useBill()
  return useMemo(() => {
    const lines = all.filter((line) => line.quantity > 0)
    if (!setup || lines.length === 0) return { result: null, error: null }
    const interstate = setup.chargeTax && !!customer?.stateCode && !!setup.sellerStateCode && customer.stateCode !== setup.sellerStateCode
    try {
      return {
        result: calculateBill({
          lines: lines.map((line) => {
            const unit = line.product.units.find((u) => u.unitId === line.unitId)
            return {
              quantity: line.quantity,
              unitPrice: unit?.price ?? 0,
              discountPercent: line.discountPercent,
              discountAmount: null,
              gstRate: line.product.gstRate,
              priceIncludesTax: line.product.priceIncludesTax,
            }
          }),
          invoiceDiscount: billDiscount,
          interstate,
          chargeTax: setup.chargeTax,
          roundOff: setup.settings.roundOff,
        }),
        error: null,
      }
    } catch (error) {
      return { result: null, error: error instanceof BillError ? error.message : 'Check the quantities and prices.' }
    }
  }, [setup, all, customer, billDiscount])
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100
}
