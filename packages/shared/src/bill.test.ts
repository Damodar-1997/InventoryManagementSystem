import { describe, expect, it } from 'vitest'
import { amountInWords, BillError, type BillInput, type BillResult, calculateBill } from './bill.ts'
import vectors from './bill-vectors.json' with { type: 'json' }

describe('calculateBill', () => {
  for (const vector of vectors.cases) {
    it(vector.name, () => {
      // Same file as the C# tests: both implementations must give exactly these values.
      expect(calculateBill(vector.input as BillInput)).toEqual(vector.expected as BillResult)
    })
  }

  it('refuses a discount larger than the line or the bill', () => {
    const line = { quantity: 1, unitPrice: 10, discountPercent: 0, discountAmount: 11, gstRate: 0, priceIncludesTax: true }
    expect(() => calculateBill({ lines: [line], invoiceDiscount: 0, interstate: false, chargeTax: true, roundOff: false })).toThrow(BillError)
    expect(() => calculateBill({ lines: [{ ...line, discountAmount: null }], invoiceDiscount: 10.01, interstate: false, chargeTax: true, roundOff: false })).toThrow(BillError)
  })
})

describe('amountInWords', () => {
  it('uses lakh and crore', () => {
    expect(amountInWords(1072.25)).toBe('Rupees one thousand seventy-two and paise twenty-five only')
    expect(amountInWords(12_50_000)).toBe('Rupees twelve lakh fifty thousand only')
    expect(amountInWords(2_01_00_000)).toBe('Rupees two crore one lakh only')
  })
})
