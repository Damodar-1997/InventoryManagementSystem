import type { NavigatorScreenParams } from '@react-navigation/native'
import type { NativeStackScreenProps } from '@react-navigation/native-stack'

/** The bottom tabs. A tab is shown only when the business has the feature and the user the permission. */
export type TabParamList = {
  Home: undefined
  Bill: undefined
  Products: undefined
  Customers: undefined
  More: undefined
  /** The app owner (Super Admin): the platform at a glance, and the businesses. */
  Platform: undefined
  Businesses: undefined
}

/** Screens opened on top of the tabs. */
export type RootStackParamList = {
  Tabs: NavigatorScreenParams<TabParamList> | undefined
  Product: { productId: string; name: string }
  /** A new product: boxes, picture, barcode (needs the internet). */
  AddProduct: undefined
  /** Stock in, out, damage…; opened from a product, it starts with that product on the list. */
  RecordStock: { productId?: string } | undefined
  Customer: { customerId: string; name: string }
  PickCustomer: undefined
  /** The bill being made: items, customer, discount, then payment. */
  Cart: undefined
  Payment: undefined
  Invoice: { invoiceId: string; change?: number }
  Invoices: undefined
  Scan: undefined
  /** A bill saved on the phone without internet. */
  OfflineBill: { number: string; total: number; change?: number; customerName: string | null; customerPhone: string | null }
  /** Offline billing: what waits to be sent, and the PIN. */
  Sync: undefined
  /** App owner screens: one business, its features and users; the plans; the server's health. */
  Business: { tenantId: string; name: string }
  BusinessFeatures: { tenantId: string; name: string }
  BusinessUsers: { tenantId: string; name: string }
  Plans: undefined
  System: undefined
  NewBusiness: undefined
  /** A new plan, or the plan with this code. */
  PlanEditor: { code: string } | undefined
}

export type RootScreenProps<T extends keyof RootStackParamList> = NativeStackScreenProps<RootStackParamList, T>

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace ReactNavigation {
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    interface RootParamList extends RootStackParamList {}
  }
}
