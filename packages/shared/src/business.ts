/**
 * Business types (ADR 0032). Every business keeps the same data; the type only changes words on the screens (a grocery
 * shop sells "items", a restaurant has a "menu", an electrical wholesaler bills "parties") and what a new business
 * starts with (its units and categories). Only the app owner sets it: the Super Admin for a server business, the host
 * in the licence for a phone-only shop.
 */
export type BusinessType = 'general' | 'grocery' | 'food' | 'electrical'

export const businessTypes: readonly { code: BusinessType; name: string; detail: string }[] = [
  { code: 'general', name: 'General shop', detail: 'Products, categories and customers' },
  { code: 'grocery', name: 'Grocery / kirana', detail: 'Items sold loose or packed: rice, oil, spices, snacks' },
  { code: 'food', name: 'Food / restaurant / bakery', detail: 'A menu with menu sections: starters, meals, sweets, drinks' },
  { code: 'electrical', name: 'Electrical / hardware wholesale', detail: 'Wires, switches, lights; bills to parties' },
]

export function isBusinessType(value: unknown): value is BusinessType {
  return value === 'general' || value === 'grocery' || value === 'food' || value === 'electrical'
}

/** Anything unknown (an older server or licence) is a general shop. */
export function businessTypeOf(value: unknown): BusinessType {
  return isBusinessType(value) ? value : 'general'
}

// ---- Words ----
// English screen text → the words this type uses instead. Telugu and Hindi come from te.ts and hi.ts under the new
// English words. A text not listed here stays as it is.

const itemCode: Record<string, string> = {
  SKU: 'Item code',
  'SKU (optional)': 'Item code (optional)',
  'The SKU': 'The item code',
  'Name, SKU or scan a barcode': 'Name, item code or scan a barcode',
  'Name, SKU, brand, model…': 'Name, item code, brand, model…',
  'Search by name, SKU, brand, model…': 'Search by name, item code, brand, model…',
}

const groceryWords: Record<string, string> = {
  ...itemCode,
  Product: 'Item',
  Products: 'Items',
  products: 'items',
  'A product': 'An item',
  'This product': 'This item',
  'Add product': 'Add item',
  '+ Add product': '+ Add item',
  'Add a product': 'Add an item',
  'Add products': 'Add items',
  'Add more products': 'Add more items',
  'All products': 'All items',
  'Active products': 'Active items',
  'New products': 'New items',
  'Product details': 'Item details',
  'Change product details': 'Change item details',
  'Save product': 'Save item',
  'Product saved': 'Item saved',
  'Search a product': 'Search an item',
  'Search products': 'Search items',
  'Find a product': 'Find an item',
  'Matching products': 'Matching items',
  'No product matches.': 'No item matches.',
  'No products match.': 'No items match.',
  'No products yet.': 'No items yet.',
  'No products found.': 'No items found.',
  'No active products here yet.': 'No active items here yet.',
  'No active product matches.': 'No active item matches.',
  'Enter the product name.': 'Enter the item name.',
  'Stop selling this product': 'Stop selling this item',
  'Sell this product again': 'Sell this item again',
  'Products & stock': 'Items & stock',
  'Products to restock': 'Items to restock',
  'Top-selling products': 'Top-selling items',
  'Import products': 'Import items',
  'Search or scan a product (F2)': 'Search or scan an item (F2)',
  'Product, SKU or barcode': 'Item, item code or barcode',
  '{n} products': '{n} items',
  '{n} products out of stock': '{n} items out of stock',
  '{n} products running low': '{n} items running low',
  'Loading products…': 'Loading items…',
  'Add at least one product.': 'Add at least one item.',
}

const foodWords: Record<string, string> = {
  ...itemCode,
  Product: 'Menu item',
  Products: 'Menu',
  products: 'menu items',
  'A product': 'A menu item',
  'This product': 'This menu item',
  'Add product': 'Add menu item',
  '+ Add product': '+ Add menu item',
  'Add a product': 'Add a menu item',
  'Add products': 'Add menu items',
  'Add more products': 'Add more menu items',
  'All products': 'Full menu',
  'Active products': 'Active menu items',
  'New products': 'New menu items',
  'Product details': 'Menu item details',
  'Change product details': 'Change menu item details',
  'Save product': 'Save menu item',
  'Product saved': 'Menu item saved',
  'Search a product': 'Search the menu',
  'Search products': 'Search the menu',
  'Find a product': 'Find a menu item',
  'Matching products': 'Matching menu items',
  'No product matches.': 'No menu item matches.',
  'No products match.': 'No menu items match.',
  'No products yet.': 'No menu items yet.',
  'No products found.': 'No menu items found.',
  'No active products here yet.': 'No active menu items here yet.',
  'No active product matches.': 'No active menu item matches.',
  'Enter the product name.': 'Enter the menu item name.',
  'Stop selling this product': 'Stop selling this menu item',
  'Sell this product again': 'Sell this menu item again',
  'Products & stock': 'Menu & stock',
  'Products to restock': 'Menu items to restock',
  'Top-selling products': 'Top-selling menu items',
  'Import products': 'Import menu items',
  'Search or scan a product (F2)': 'Search or scan a menu item (F2)',
  'Product, SKU or barcode': 'Menu item, item code or barcode',
  '{n} products': '{n} menu items',
  '{n} products out of stock': '{n} menu items out of stock',
  '{n} products running low': '{n} menu items running low',
  'Loading products…': 'Loading the menu…',
  'Add at least one product.': 'Add at least one menu item.',
  Category: 'Menu section',
  Categories: 'Menu sections',
  'All categories': 'All menu sections',
  '+ New category': '+ New menu section',
  'New category': 'New menu section',
  'Add category': 'Add menu section',
  'Edit category': 'Edit menu section',
  'Save category': 'Save menu section',
  'Change category': 'Change menu section',
  'No category': 'No menu section',
  'Enter the category name.': 'Enter the menu section name.',
  'Groups of products, the tabs of the billing screen': 'Sections of the menu, the tabs of the billing screen',
}

const electricalWords: Record<string, string> = {
  ...itemCode,
  Customer: 'Party',
  Customers: 'Parties',
  '{n} customers': '{n} parties',
  'Add customer': 'Add party',
  'New customer': 'New party',
  'Choose customer': 'Choose party',
  'Choose a saved customer': 'Choose a saved party',
  'Choose another customer': 'Choose another party',
  'Walk-in customer': 'Cash party',
  'Walk-in customer instead': 'Cash party instead',
  'Walk-in · find customer (F4)': 'Cash party · find party (F4)',
  'Customer (F4)': 'Party (F4)',
  'No customer found.': 'No party found.',
  'No customers found.': 'No parties found.',
  'No customer matches.': 'No party matches.',
  'No customers match.': 'No parties match.',
  'Matching customers': 'Matching parties',
  'Search customers': 'Search parties',
  'Search customer by name or phone': 'Search party by name or phone',
  'Bill number, customer or phone': 'Bill number, party or phone',
  'Customers owe {amount}': 'Parties owe {amount}',
  'Customers who owe money': 'Parties who owe money',
  'This customer': 'This party',
  'Selected customer': 'Selected party',
  'Remove customer': 'Remove party',
  'Send to customer': 'Send to party',
  'Sent to the customer': 'Sent to the party',
  'Enter the customer’s name.': 'Enter the party’s name.',
}

export const businessWords: Readonly<Record<BusinessType, Readonly<Record<string, string>>>> = {
  general: {},
  grocery: groceryWords,
  food: foodWords,
  electrical: electricalWords,
}

/** The text this business type shows instead of `text` (English), or `text` itself. */
export function businessText(type: BusinessType, text: string): string {
  return businessWords[type][text] ?? text
}

/** The business type now shown, for the whole app (like the language): set from the signed-in business. */
function createBusinessTypeStore() {
  let current: BusinessType = 'general'
  const listeners = new Set<() => void>()
  return {
    get: (): BusinessType => current,
    set(type: BusinessType) {
      if (type === current) return
      current = type
      for (const listener of listeners) listener()
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

export const businessTypeStore = createBusinessTypeStore()

// ---- What a new business starts with ----

/** A unit added for this type, beside the usual ones (PCS, BOX, KG, L, M, …). */
export interface StarterUnit {
  code: string
  name: string
  decimals: number
  uqc: string
}

export interface BusinessStarter {
  units: StarterUnit[]
  /** Given only to a business that has no categories yet; the owner renames or switches off what they don't need. */
  categories: string[]
}

export const businessStarters: Readonly<Record<BusinessType, BusinessStarter>> = {
  general: { units: [], categories: [] },
  grocery: {
    units: [{ code: 'BAG', name: 'Bags', decimals: 0, uqc: 'BAG' }],
    categories: ['Rice & grains', 'Dals & pulses', 'Oils & ghee', 'Spices & masala', 'Snacks & biscuits', 'Tea, coffee & drinks', 'Dairy & eggs', 'Soaps & cleaning', 'Personal care'],
  },
  food: {
    units: [{ code: 'PLT', name: 'Plates', decimals: 0, uqc: 'NOS' }],
    categories: ['Starters', 'Main course', 'Rice & biryani', 'Breads', 'Snacks', 'Sweets & desserts', 'Bakery', 'Drinks'],
  },
  electrical: {
    units: [
      { code: 'COIL', name: 'Coils', decimals: 0, uqc: 'NOS' },
      { code: 'ROLL', name: 'Rolls', decimals: 0, uqc: 'ROL' },
      { code: 'BDL', name: 'Bundles', decimals: 0, uqc: 'BDL' },
    ],
    categories: ['Wires & cables', 'Switches & sockets', 'Lights & LED', 'Fans', 'MCB & distribution boards', 'Pipes & conduits', 'Fittings & accessories', 'Tools'],
  },
}
