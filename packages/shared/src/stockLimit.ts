import type { SaleProduct } from './contracts.ts'

/**
 * The most of a product a bill line may take, so a bill never asks for more than the stock (website and phone billing).
 * Always, also when the owner allows stock below zero elsewhere (adjustments, offline sync): the owner asked that a
 * bill never takes more than the stock. The server checks again when the bill is saved.
 *
 * Stock is counted in the product's base unit: a line in another unit (a box of 12) uses quantity × factor of it. Lines
 * of the same product share the stock, and a line of one batch also shares that batch's stock.
 */
export interface StockLineRef {
  /** Each line's own id; the line being changed is left out of "what the other lines take". */
  key: string
  productId: string
  unitId: string
  batchId?: string | null
  quantity: number
}

/** Rounds down to the decimals the unit allows (2.999 of a unit with 0 decimals is 2). */
function floorTo(value: number, decimals: number): number {
  const scale = 10 ** decimals
  return Math.floor(value * scale + 1e-9) / scale
}

/**
 * The most the line `key` (or a new line when `key` is null) may have, in the line's unit. Never below 0.
 */
export function maxLineQuantity(
  product: SaleProduct,
  line: { key: string | null; unitId: string; batchId?: string | null },
  lines: readonly StockLineRef[],
): number {
  const unit = product.units.find((u) => u.unitId === line.unitId) ?? product.units[0]
  const factor = unit?.factor && unit.factor > 0 ? unit.factor : 1
  const others = lines.filter((l) => l.productId === product.id && l.key !== line.key)
  const baseOf = (l: StockLineRef) => l.quantity * (product.units.find((u) => u.unitId === l.unitId)?.factor || 1)
  let left = product.available - others.reduce((sum, l) => sum + baseOf(l), 0)
  if (line.batchId) {
    const batch = product.batches.find((b) => b.id === line.batchId)
    if (batch) left = Math.min(left, batch.available - others.filter((l) => l.batchId === line.batchId).reduce((sum, l) => sum + baseOf(l), 0))
  }
  return Math.max(0, floorTo(left / factor, unit?.decimals ?? 0))
}

/** A typed or stepped quantity kept within the stock: `{ quantity, capped }` (capped: it was more than the stock). */
export function withinStock(wanted: number, max: number): { quantity: number; capped: boolean } {
  return wanted > max ? { quantity: max, capped: true } : { quantity: wanted, capped: false }
}
