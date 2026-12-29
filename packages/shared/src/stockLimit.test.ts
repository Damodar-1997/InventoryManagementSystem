import { describe, expect, it } from 'vitest'
import type { SaleProduct } from './contracts.ts'
import { maxLineQuantity, withinStock, type StockLineRef } from './stockLimit.ts'

const product = (available: number, extra: Partial<SaleProduct> = {}): SaleProduct => ({
  id: 'p',
  sku: 'P',
  name: 'Soap',
  hsnCode: null,
  gstRate: 0,
  priceIncludesTax: true,
  trackingMode: 'none',
  available,
  units: [
    { unitId: 'pc', code: 'PC', decimals: 0, factor: 1, price: 10, minPrice: null, mrp: null, isDefault: true },
    { unitId: 'box', code: 'BOX', decimals: 0, factor: 12, price: 110, minPrice: null, mrp: null, isDefault: false },
    { unitId: 'kg', code: 'KG', decimals: 3, factor: 1, price: 50, minPrice: null, mrp: null, isDefault: false },
  ],
  batches: [],
  matchedBarcode: null,
  matchedUnitId: null,
  categoryId: null,
  imageId: null,
  ...extra,
})
const line = (key: string, unitId: string, quantity: number, batchId: string | null = null): StockLineRef => ({ key, productId: 'p', unitId, quantity, batchId })

describe('the stock limit of a bill line', () => {
  it('is the stock for a new line', () => {
    expect(maxLineQuantity(product(7), { key: null, unitId: 'pc' }, [])).toBe(7)
  })

  it('leaves out what other lines of the product take, in base units', () => {
    // 30 pieces; one box (12) is on the bill already: 18 pieces left for the piece line.
    expect(maxLineQuantity(product(30), { key: 'a', unitId: 'pc' }, [line('a', 'pc', 5), line('b', 'box', 1)])).toBe(18)
  })

  it('rounds down to whole units of a bigger unit', () => {
    expect(maxLineQuantity(product(30), { key: null, unitId: 'box' }, [])).toBe(2)
  })

  it('keeps decimals for a unit that has them', () => {
    expect(maxLineQuantity(product(2.5), { key: null, unitId: 'kg' }, [])).toBe(2.5)
  })

  it('is never below zero, also for no stock', () => {
    expect(maxLineQuantity(product(0), { key: null, unitId: 'pc' }, [])).toBe(0)
    expect(maxLineQuantity(product(-3), { key: null, unitId: 'pc' }, [])).toBe(0)
  })

  it('also stays within the chosen batch', () => {
    const p = product(20, { trackingMode: 'batch', batches: [{ id: 'b1', batchNo: 'B1', expiryDate: null, available: 4 }] })
    expect(maxLineQuantity(p, { key: null, unitId: 'pc', batchId: 'b1' }, [line('x', 'pc', 1, 'b1')])).toBe(3)
  })

  it('cuts a quantity down to the limit and says so', () => {
    expect(withinStock(9, 7)).toEqual({ quantity: 7, capped: true })
    expect(withinStock(3, 7)).toEqual({ quantity: 3, capped: false })
  })
})
