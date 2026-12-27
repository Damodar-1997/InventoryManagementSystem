import type { NavigatorScreenParams } from '@react-navigation/native'
import type { NativeStackScreenProps } from '@react-navigation/native-stack'

/** The bottom tabs. A tab is shown only when the business has the feature and the user the permission. */
export type TabParamList = {
  Home: undefined
  Bill: undefined
  Products: undefined
  Customers: undefined
  More: undefined
}

/** Screens opened on top of the tabs. */
export type RootStackParamList = {
  Tabs: NavigatorScreenParams<TabParamList> | undefined
  Product: { productId: string; name: string }
  Customer: { customerId: string; name: string }
  PickCustomer: undefined
  Payment: undefined
  Invoice: { invoiceId: string; change?: number }
  Invoices: undefined
  Scan: undefined
}

export type RootScreenProps<T extends keyof RootStackParamList> = NativeStackScreenProps<RootStackParamList, T>

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace ReactNavigation {
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    interface RootParamList extends RootStackParamList {}
  }
}
