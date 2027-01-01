import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { createNativeStackNavigator } from '@react-navigation/native-stack'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useAuth } from './authContext'
import { useBill } from './billContext'
import type { RootStackParamList, TabParamList } from './navigation'
import { BillScreen, CartScreen } from './screens/BillScreen'
import { CustomerScreen, CustomersScreen, PickCustomerScreen } from './screens/CustomersScreen'
import { HomeScreen } from './screens/HomeScreen'
import { InvoiceScreen, InvoicesScreen } from './screens/InvoiceScreen'
import { MoreScreen } from './screens/MoreScreen'
import { LookScreen } from './LookSettings'
import { PaymentScreen } from './screens/PaymentScreen'
import { AddProductScreen } from './screens/AddProductScreen'
import { CategoriesScreen, EditProductScreen } from './screens/CatalogScreens'
import { ProductScreen, ProductsScreen } from './screens/ProductsScreen'
import { RecordStockScreen } from './screens/RecordStockScreen'
import { ScanScreen } from './screens/ScanScreen'
import { BusinessFeaturesScreen, BusinessScreen, BusinessesScreen, BusinessUsersScreen, NewBusinessScreen, PlanEditorScreen, PlansScreen, PlatformHomeScreen, SystemScreen } from './screens/PlatformScreens'
import { OfflineBillScreen, SyncBadge, SyncScreen } from './screens/SyncScreen'
import { UnlockScreen } from './screens/UnlockScreen'
import { ChangePasswordScreen, SignInScreen } from './screens/SignInScreen'
import { backdrop, colors } from './theme'
import { BillTabButton } from './tabBar'
import { tabBarBase, tabIcon, useStockBadge } from './tabOptions'
import { useBusinessWords, useServerLanguage, useT } from './i18n'
import { Loading } from './ui'

const Stack = createNativeStackNavigator<RootStackParamList>()
const Tab = createBottomTabNavigator<TabParamList>()

function Tabs() {
  const t = useT()
  const { can } = useAuth()
  const stockBadge = useStockBadge()
  const home = can({ permission: 'dashboard.view' })
  const bill = can({ feature: 'SALES', permission: 'sales.invoice.create' })
  // Bill sits in the middle as the round ₹ button; a cashier without the dashboard starts on it.
  return (
    <Tab.Navigator initialRouteName={home ? 'Home' : bill ? 'Bill' : undefined} screenOptions={{ ...tabBarBase, headerRight: () => <SyncBadge /> }}>
      {home && <Tab.Screen name="Home" component={HomeScreen} options={{ title: t('Dashboard'), tabBarLabel: t('Home'), tabBarIcon: tabIcon('home') }} />}
      {can({ feature: 'PRODUCTS', permission: 'products.view' }) && (
        <Tab.Screen name="Products" component={ProductsScreen} options={{ title: t('Products & stock'), tabBarLabel: t('Stock'), tabBarIcon: tabIcon('stock'), tabBarBadge: stockBadge }} />
      )}
      {bill && (
        <Tab.Screen
          name="Bill"
          component={BillScreen}
          options={{ title: t('New bill'), tabBarLabel: t('Bill'), tabBarButton: (props) => <BillTabButton {...props} label={t('Bill')} /> }}
        />
      )}
      {can({ feature: 'CUSTOMERS', permission: 'customers.view' }) && (
        <Tab.Screen name="Customers" component={CustomersScreen} options={{ title: t('Customers'), tabBarIcon: tabIcon('customers') }} />
      )}
      <Tab.Screen name="More" component={MoreScreen} options={{ title: t('More'), tabBarIcon: tabIcon('more') }} />
    </Tab.Navigator>
  )
}

/** The app owner's tabs: no business, so none of the business tabs. */
function PlatformTabs() {
  const t = useT()
  const { can } = useAuth()
  return (
    <Tab.Navigator screenOptions={tabBarBase}>
      {can({ permission: 'platform.tenants.view' }) && (
        <>
          <Tab.Screen name="Platform" component={PlatformHomeScreen} options={{ title: t('Platform'), tabBarLabel: t('Home'), tabBarIcon: tabIcon('home') }} />
          <Tab.Screen name="Businesses" component={BusinessesScreen} options={{ title: t('Businesses'), tabBarIcon: tabIcon('businesses') }} />
        </>
      )}
      <Tab.Screen name="More" component={MoreScreen} options={{ title: t('More'), tabBarIcon: tabIcon('more') }} />
    </Tab.Navigator>
  )
}

export function RootNavigator() {
  const t = useT()
  const { state } = useAuth()
  // The signed-in user's own language, the same on the website.
  useServerLanguage(state.status === 'signedIn' ? state.context.user.language : undefined)
  // The business's own words (ADR 0032), as on the website.
  useBusinessWords(state.status === 'signedIn' ? state.context.tenant?.businessType : undefined)
  const queryClient = useQueryClient()
  const { clear } = useBill()

  // After signing out nothing of the last user stays on the phone: cached screens and the bill in progress go.
  useEffect(() => {
    if (state.status === 'signedOut') {
      queryClient.clear()
      clear()
    }
  }, [state.status, queryClient, clear])

  if (state.status === 'starting') return <Loading kind="spinner" />

  return (
    <Stack.Navigator screenOptions={{ headerTintColor: colors.primary, headerTitleStyle: { color: colors.text }, contentStyle: backdrop(), headerStyle: { backgroundColor: colors.bar } }}>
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
          <Stack.Screen name="EditProduct" component={EditProductScreen} options={({ route }) => ({ title: route.params.name })} />
          <Stack.Screen name="Categories" component={CategoriesScreen} options={{ title: t('Categories') }} />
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
          <Stack.Screen name="Look" component={LookScreen} options={{ title: t('Style and colours') }} />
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
