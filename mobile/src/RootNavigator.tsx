import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { createNativeStackNavigator } from '@react-navigation/native-stack'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { Text } from 'react-native'
import { useAuth } from './authContext'
import { useBill } from './billContext'
import type { RootStackParamList, TabParamList } from './navigation'
import { BillScreen, CartScreen } from './screens/BillScreen'
import { CustomerScreen, CustomersScreen, PickCustomerScreen } from './screens/CustomersScreen'
import { HomeScreen } from './screens/HomeScreen'
import { InvoiceScreen, InvoicesScreen } from './screens/InvoiceScreen'
import { MoreScreen } from './screens/MoreScreen'
import { PaymentScreen } from './screens/PaymentScreen'
import { AddProductScreen } from './screens/AddProductScreen'
import { ProductScreen, ProductsScreen } from './screens/ProductsScreen'
import { RecordStockScreen } from './screens/RecordStockScreen'
import { ScanScreen } from './screens/ScanScreen'
import { BusinessFeaturesScreen, BusinessScreen, BusinessesScreen, BusinessUsersScreen, NewBusinessScreen, PlanEditorScreen, PlansScreen, PlatformHomeScreen, SystemScreen } from './screens/PlatformScreens'
import { OfflineBillScreen, SyncBadge, SyncScreen } from './screens/SyncScreen'
import { UnlockScreen } from './screens/UnlockScreen'
import { ChangePasswordScreen, SignInScreen } from './screens/SignInScreen'
import { colors } from './theme'
import { useServerLanguage, useT } from './i18n'
import { Loading } from './ui'

const Stack = createNativeStackNavigator<RootStackParamList>()
const Tab = createBottomTabNavigator<TabParamList>()

/** A simple text icon, so the app needs no icon font. */
function TabIcon({ symbol, color }: { symbol: string; color: string }) {
  return <Text style={{ color, fontSize: 18, fontWeight: '700' }}>{symbol}</Text>
}

function Tabs() {
  const t = useT()
  const { can } = useAuth()
  return (
    <Tab.Navigator
      screenOptions={{ tabBarActiveTintColor: colors.primary, tabBarInactiveTintColor: colors.muted, headerTitleStyle: { fontWeight: '700' }, headerRight: () => <SyncBadge /> }}
    >
      {can({ permission: 'dashboard.view' }) && (
        <Tab.Screen name="Home" component={HomeScreen} options={{ title: t('Dashboard'), tabBarLabel: t('Home'), tabBarIcon: ({ color }) => <TabIcon symbol="⌂" color={color} /> }} />
      )}
      {can({ feature: 'SALES', permission: 'sales.invoice.create' }) && (
        <Tab.Screen name="Bill" component={BillScreen} options={{ title: t('New bill'), tabBarLabel: t('Bill'), tabBarIcon: ({ color }) => <TabIcon symbol="₹" color={color} /> }} />
      )}
      {can({ feature: 'PRODUCTS', permission: 'products.view' }) && (
        <Tab.Screen name="Products" component={ProductsScreen} options={{ title: t('Products & stock'), tabBarLabel: t('Stock'), tabBarIcon: ({ color }) => <TabIcon symbol="▦" color={color} /> }} />
      )}
      {can({ feature: 'CUSTOMERS', permission: 'customers.view' }) && (
        <Tab.Screen name="Customers" component={CustomersScreen} options={{ title: t('Customers'), tabBarIcon: ({ color }) => <TabIcon symbol="☺" color={color} /> }} />
      )}
      <Tab.Screen name="More" component={MoreScreen} options={{ title: t('More'), tabBarIcon: ({ color }) => <TabIcon symbol="≡" color={color} /> }} />
    </Tab.Navigator>
  )
}

/** The app owner's tabs: no business, so none of the business tabs. */
function PlatformTabs() {
  const t = useT()
  const { can } = useAuth()
  return (
    <Tab.Navigator screenOptions={{ tabBarActiveTintColor: colors.primary, tabBarInactiveTintColor: colors.muted, headerTitleStyle: { fontWeight: '700' } }}>
      {can({ permission: 'platform.tenants.view' }) && (
        <>
          <Tab.Screen name="Platform" component={PlatformHomeScreen} options={{ title: t('Platform'), tabBarLabel: t('Home'), tabBarIcon: ({ color }) => <TabIcon symbol="⌂" color={color} /> }} />
          <Tab.Screen name="Businesses" component={BusinessesScreen} options={{ title: t('Businesses'), tabBarIcon: ({ color }) => <TabIcon symbol="▦" color={color} /> }} />
        </>
      )}
      <Tab.Screen name="More" component={MoreScreen} options={{ title: t('More'), tabBarIcon: ({ color }) => <TabIcon symbol="≡" color={color} /> }} />
    </Tab.Navigator>
  )
}

export function RootNavigator() {
  const t = useT()
  const { state } = useAuth()
  // The signed-in user's own language, the same on the website.
  useServerLanguage(state.status === 'signedIn' ? state.context.user.language : undefined)
  const queryClient = useQueryClient()
  const { clear } = useBill()

  // After signing out nothing of the last user stays on the phone: cached screens and the bill in progress go.
  useEffect(() => {
    if (state.status === 'signedOut') {
      queryClient.clear()
      clear()
    }
  }, [state.status, queryClient, clear])

  if (state.status === 'starting') return <Loading />

  return (
    <Stack.Navigator screenOptions={{ headerTintColor: colors.primary, headerTitleStyle: { color: colors.text }, contentStyle: { backgroundColor: colors.background } }}>
      {state.status === 'signedOut' ? (
        <Stack.Screen name="Tabs" component={SignInScreen} options={{ headerShown: false }} />
      ) : state.status === 'locked' ? (
        <Stack.Screen name="Tabs" component={UnlockScreen} options={{ headerShown: false }} />
      ) : state.status === 'changePassword' ? (
        <Stack.Screen name="Tabs" component={ChangePasswordScreen} options={{ headerShown: false }} />
      ) : (
        <>
          <Stack.Screen name="Tabs" component={state.context.user.isPlatformAdmin ? PlatformTabs : Tabs} options={{ headerShown: false }} />
          <Stack.Screen name="Product" component={ProductScreen} options={({ route }) => ({ title: route.params.name })} />
          <Stack.Screen name="AddProduct" component={AddProductScreen} options={{ title: t('Add product') }} />
          <Stack.Screen name="RecordStock" component={RecordStockScreen} options={{ title: t('Record stock') }} />
          <Stack.Screen name="Customer" component={CustomerScreen} options={({ route }) => ({ title: route.params.name })} />
          <Stack.Screen name="PickCustomer" component={PickCustomerScreen} options={{ title: t('Choose customer'), presentation: 'modal' }} />
          <Stack.Screen name="Cart" component={CartScreen} options={{ title: t('Bill') }} />
          <Stack.Screen name="Payment" component={PaymentScreen} options={{ title: t('Payment'), animation: 'slide_from_bottom' }} />
          <Stack.Screen name="Invoice" component={InvoiceScreen} options={{ title: t('Bill') }} />
          <Stack.Screen name="Invoices" component={InvoicesScreen} options={{ title: t('Recent bills') }} />
          <Stack.Screen name="Scan" component={ScanScreen} options={{ headerShown: false, presentation: 'fullScreenModal' }} />
          <Stack.Screen name="OfflineBill" component={OfflineBillScreen} options={{ title: t('Bill saved'), headerBackVisible: false }} />
          <Stack.Screen name="Sync" component={SyncScreen} options={{ title: t('Sync') }} />
          <Stack.Screen name="Business" component={BusinessScreen} options={({ route }) => ({ title: route.params.name })} />
          <Stack.Screen name="BusinessFeatures" component={BusinessFeaturesScreen} options={({ route }) => ({ title: `Features · ${route.params.name}` })} />
          <Stack.Screen name="BusinessUsers" component={BusinessUsersScreen} options={({ route }) => ({ title: `Users · ${route.params.name}` })} />
          <Stack.Screen name="Plans" component={PlansScreen} options={{ title: t('Plans') }} />
          <Stack.Screen name="System" component={SystemScreen} options={{ title: t('System') }} />
          <Stack.Screen name="NewBusiness" component={NewBusinessScreen} options={{ title: t('New business') }} />
          <Stack.Screen name="PlanEditor" component={PlanEditorScreen} options={({ route }) => ({ title: route.params?.code ? t('Edit plan') : t('New plan') })} />
        </>
      )}
    </Stack.Navigator>
  )
}
