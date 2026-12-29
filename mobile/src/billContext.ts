import { BillError, calculateBill, type BillResult, type BillingSetup, type CustomerPick, type SaleProduct } from '@ims/shared'
import { createContext, useContext, useMemo } from 'react'

/** One line of the bill being made. */
export interface BillLine {
  key: string
  product: SaleProduct
  unitId: string
  quantity: number
  discountPercent: number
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
  /** Adds `quantity` (default 1) of the product, to its line in that unit if there is one. */
  add: (product: SaleProduct, unitId?: string | null, quantity?: number) => void
  setQuantity: (key: string, quantity: number) => void
  setDiscount: (key: string, percent: number) => void
  remove: (key: string) => void
  setCustomer: (customer: CustomerPick | null) => void
  setWalkIn: (name: string, phone: string) => void
  setBillDiscount: (amount: number) => void
  clear: () => void
}

export const BillContext = createContext<BillValue | null>(null)

export function useBill(): BillValue {
  const value = useContext(BillContext)
  if (!value) throw new Error('useBill must be used inside BillProvider')
  return value
}

/** The bill's totals, with the same GST maths as the server (packages/shared bill.ts). */
export function useBillTotals(setup: BillingSetup | undefined): { result: BillResult | null; error: string | null } {
  const { lines, customer, billDiscount } = useBill()
  return useMemo(() => {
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
  }, [setup, lines, customer, billDiscount])
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100
}
