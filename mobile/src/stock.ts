import type { AdjustmentType } from '@ims/shared'
import type { AuthValue } from './authContext'

/** The kinds of stock change a phone can record (a physical count is done on the web). */
export type StockChangeType = Exclude<AdjustmentType, 'physical_count'>

/** Stock in first: the everyday choice. */
export const stockChangeTypes: StockChangeType[] = ['stock_in', 'stock_out', 'damage', 'expiry', 'correction', 'opening']

export const stockChangeLabels: Record<StockChangeType, string> = {
  opening: 'Opening stock',
  stock_in: 'Stock in',
  stock_out: 'Stock out',
  damage: 'Damage',
  expiry: 'Expired',
  correction: 'Correction',
}

/** The same words as the web's Record stock page. */
export const stockChangeHints: Record<StockChangeType, string> = {
  opening: 'Stock you already had when you started using the app.',
  stock_in: 'Stock received without a purchase bill, such as a gift or a return from a branch.',
  stock_out: 'Stock used or given away without a sale, such as samples or own use.',
  damage: 'Broken or spoiled stock written off.',
  expiry: 'Expired stock removed from the shelf.',
  correction: 'Fix a mistake: a positive quantity adds stock, a negative one removes it.',
}

/** The permission each type needs; the server checks the same rule. */
const stockChangePermission: Record<StockChangeType, string> = {
  opening: 'inventory.opening_stock',
  stock_in: 'inventory.stock_in',
  stock_out: 'inventory.stock_out',
  damage: 'inventory.adjust',
  expiry: 'inventory.adjust',
  correction: 'inventory.adjust',
}

/** The types this user may record (none: no Record stock button). */
export function allowedStockChanges(can: AuthValue['can']): StockChangeType[] {
  return stockChangeTypes.filter((type) => can({ feature: 'INVENTORY', permission: stockChangePermission[type] }))
}

/** Stock coming in: it may carry a cost, and a new batch its expiry date. */
export const isIncoming = (type: StockChangeType) => type === 'opening' || type === 'stock_in'

/** Stock out, damage, expiry and corrections must say why (the server asks the same). */
export const needsReason = (type: StockChangeType) => !isIncoming(type)
