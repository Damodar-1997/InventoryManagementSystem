/**
 * Bill totals and GST: the same algorithm as the server's BillCalculator (C#), checked against the same vectors
 * (bill-vectors.json). The server's totals are the ones saved; these give the billing screen instant totals.
 *
 * All arithmetic is in whole paise (BigInt) with exact division rounded half-up, so it cannot drift from the server.
 */

export interface BillLineInput {
  quantity: number
  unitPrice: number
  discountPercent: number
  /** When set, used instead of discountPercent. */
  discountAmount: number | null
  gstRate: number
  priceIncludesTax: boolean
}

export interface BillInput {
  lines: BillLineInput[]
  /** Amount off the whole bill, shared over the lines pro-rata. */
  invoiceDiscount: number
  interstate: boolean
  /** False for a bill of supply: no GST added or backed out. */
  chargeTax: boolean
  roundOff: boolean
}

export interface BillLineResult {
  gross: number
  lineDiscount: number
  invoiceDiscountShare: number
  taxable: number
  taxRate: number
  cgst: number
  sgst: number
  igst: number
  lineTotal: number
}

export interface BillTaxRow {
  rate: number
  taxable: number
  cgst: number
  sgst: number
  igst: number
}

export interface BillResult {
  lines: BillLineResult[]
  subtotal: number
  itemDiscountTotal: number
  invoiceDiscount: number
  taxable: number
  cgst: number
  sgst: number
  igst: number
  roundOff: number
  grandTotal: number
  taxSummary: BillTaxRow[]
}

export class BillError extends Error {}

/** a / b rounded half-up (a ≥ 0, b > 0). */
const divideHalfUp = (a: bigint, b: bigint): bigint => (2n * a + b) / (2n * b)

function scaled(value: number, scale: number): bigint {
  const raw = value * scale
  const rounded = Math.round(raw)
  if (!Number.isFinite(raw) || Math.abs(raw - rounded) > 1e-6) throw new BillError(`${value} has more decimals than allowed.`)
  return BigInt(rounded)
}

const paise = (rupees: number) => scaled(rupees, 100)
const rupees = (value: bigint) => Number(value) / 100
const sum = (values: bigint[]) => values.reduce((a, b) => a + b, 0n)

function share(amount: bigint, weights: bigint[]): bigint[] {
  const shares = weights.map(() => 0n)
  if (amount === 0n) return shares
  const total = sum(weights)
  if (amount < 0n || amount > total) throw new BillError('The bill discount is more than the bill amount.')
  let last = -1
  weights.forEach((w, i) => {
    if (w > 0n) last = i
  })
  let given = 0n
  for (let i = 0; i < weights.length; i++) {
    if (i === last) {
      shares[i] = amount - given
      break
    }
    shares[i] = divideHalfUp(amount * weights[i]!, total)
    given += shares[i]!
  }
  return shares
}

export function calculateBill(input: BillInput): BillResult {
  const gross: bigint[] = []
  const discount: bigint[] = []
  const net: bigint[] = []
  input.lines.forEach((line, i) => {
    const g = divideHalfUp(scaled(line.quantity, 1000) * paise(line.unitPrice), 1000n)
    const d = line.discountAmount !== null ? paise(line.discountAmount) : divideHalfUp(g * scaled(line.discountPercent, 100), 10_000n)
    if (d < 0n || d > g) throw new BillError(`Line ${i + 1}: the discount is more than the line amount.`)
    gross.push(g)
    discount.push(d)
    net.push(g - d)
  })

  const invoiceDiscount = paise(input.invoiceDiscount)
  const shares = share(invoiceDiscount, net)

  const lines: BillLineResult[] = input.lines.map((line, i) => {
    const amount = net[i]! - shares[i]!
    const rate = input.chargeTax ? scaled(line.gstRate, 100) : 0n
    let taxable: bigint
    let cgst = 0n
    let sgst = 0n
    let igst = 0n
    if (rate === 0n) {
      taxable = amount
    } else if (line.priceIncludesTax) {
      if (input.interstate) igst = divideHalfUp(amount * rate, 10_000n + rate)
      else cgst = sgst = divideHalfUp(amount * rate, 2n * (10_000n + rate))
      taxable = amount - cgst - sgst - igst
    } else {
      taxable = amount
      if (input.interstate) igst = divideHalfUp(amount * rate, 10_000n)
      else cgst = sgst = divideHalfUp(amount * rate, 20_000n)
    }
    return {
      gross: rupees(gross[i]!),
      lineDiscount: rupees(discount[i]!),
      invoiceDiscountShare: rupees(shares[i]!),
      taxable: rupees(taxable),
      taxRate: Number(rate) / 100,
      cgst: rupees(cgst),
      sgst: rupees(sgst),
      igst: rupees(igst),
      lineTotal: rupees(taxable + cgst + sgst + igst),
    }
  })

  const lineTotals = lines.map((l) => paise(l.lineTotal))
  const total = sum(lineTotals)
  const roundOff = input.roundOff ? divideHalfUp(total, 100n) * 100n - total : 0n
  const byRate = new Map<number, BillTaxRow>()
  for (const l of lines) {
    const row = byRate.get(l.taxRate) ?? { rate: l.taxRate, taxable: 0, cgst: 0, sgst: 0, igst: 0 }
    row.taxable = rupees(paise(row.taxable) + paise(l.taxable))
    row.cgst = rupees(paise(row.cgst) + paise(l.cgst))
    row.sgst = rupees(paise(row.sgst) + paise(l.sgst))
    row.igst = rupees(paise(row.igst) + paise(l.igst))
    byRate.set(l.taxRate, row)
  }
  const total2 = (pick: (l: BillLineResult) => number) => rupees(sum(lines.map((l) => paise(pick(l)))))

  return {
    lines,
    subtotal: rupees(sum(gross)),
    itemDiscountTotal: rupees(sum(discount)),
    invoiceDiscount: rupees(invoiceDiscount),
    taxable: total2((l) => l.taxable),
    cgst: total2((l) => l.cgst),
    sgst: total2((l) => l.sgst),
    igst: total2((l) => l.igst),
    roundOff: rupees(roundOff),
    grandTotal: rupees(total + roundOff),
    taxSummary: [...byRate.values()].sort((a, b) => a.rate - b.rate),
  }
}

/** "Rupees one thousand seventy-two and paise twenty-five only", Indian numbering (lakh, crore). */
export function amountInWords(amount: number): string {
  const ones = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
  const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
  const below100 = (n: number) => (n < 20 ? ones[n]! : `${tens[Math.floor(n / 10)]!}${n % 10 ? `-${ones[n % 10]!}` : ''}`)
  const below1000 = (n: number) => [n >= 100 ? `${ones[Math.floor(n / 100)]!} hundred` : '', n % 100 ? below100(n % 100) : ''].filter(Boolean).join(' ')
  const words = (n: number): string => {
    if (n === 0) return 'zero'
    const parts: string[] = []
    const crore = Math.floor(n / 10_000_000)
    const lakh = Math.floor((n % 10_000_000) / 100_000)
    const thousand = Math.floor((n % 100_000) / 1000)
    const rest = n % 1000
    if (crore) parts.push(`${words(crore)} crore`)
    if (lakh) parts.push(`${below100(lakh)} lakh`)
    if (thousand) parts.push(`${below100(thousand)} thousand`)
    if (rest) parts.push(below1000(rest))
    return parts.join(' ')
  }
  const total = Math.round(amount * 100)
  const whole = Math.floor(total / 100)
  const fraction = total % 100
  const text = `Rupees ${words(whole)}${fraction ? ` and paise ${below100(fraction)}` : ''} only`
  return text.charAt(0).toUpperCase() + text.slice(1)
}
