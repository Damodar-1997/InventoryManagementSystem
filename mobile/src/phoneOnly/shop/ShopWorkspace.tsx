import { businessTypes, formatDate, formatDateTime, languages } from '@ims/shared'
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { useNavigation } from '@react-navigation/native'
import { createNativeStackNavigator } from '@react-navigation/native-stack'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { View } from 'react-native'
import { AuthContext, type AuthValue } from '../../authContext'
import { BillProvider } from '../../bill'
import { useBusinessWords, useLanguage, useT } from '../../i18n'
import { onAppActive } from '../../appActive'
import { localHandler, setLocalHandler } from '../../localApi'
import type { RootStackParamList, TabParamList } from '../../navigation'
import { BillScreen, CartScreen } from '../../screens/BillScreen'
import { CustomerScreen, CustomersScreen, PickCustomerScreen } from '../../screens/CustomersScreen'
import { HomeScreen, type AttentionItem } from '../../screens/HomeScreen'
import { api } from '../../session'
import { InvoiceScreen, InvoicesScreen } from '../../screens/InvoiceScreen'
import { PaymentScreen } from '../../screens/PaymentScreen'
import { AddProductScreen } from '../../screens/AddProductScreen'
import { ProductScreen, ProductsScreen } from '../../screens/ProductsScreen'
import { RecordStockScreen } from '../../screens/RecordStockScreen'
import { ScanScreen } from '../../screens/ScanScreen'
import { colors, sheet, space } from '../../theme'
import { BillTabButton } from '../../tabBar'
import { LookSettings } from '../../LookSettings'
import { LookNavigation } from '../../LookNavigation'
import { tabBarBase, tabIcon, useStockBadge } from '../../tabOptions'
import { Badge, Button, Card, Chips, ErrorBox, Field, ListItem, Muted, Notice, Row, Screen, Title } from '../../ui'
import { Avatar, PhotoPicker } from '../../ProfilePhoto'
import { setUserPhoto } from './admin'
import { SwitchCard } from '../appSwitch'
import { TestOnlyShopCard } from '../testOnly'
import { CodeBox, Page } from '../widgets'
import { ShopRoleScreen, ShopRolesScreen, ShopUserScreen, ShopUsersScreen } from './AdminScreens'
import { BACKUP_REMINDER_DAYS, isOwner, lastBackupAt } from './backup'
import { OwnerEmailCard } from './EmailCards'
import { setEngineActor } from './engine'
import type { WaitingProduct } from './engine/catalog'
import { shrinkOldPicturesOnce } from './shrinkPictures'
import { MIN_PASSWORD, passwordProblem } from './identity'
import { LicenceBanner } from './LicenceBanner'
import { useLicence } from './licenceContext'
import { stopMessage } from './licenceText'
import { MainPhoneLink } from './phones/MainPhoneLink'
import { AddPhoneScreen, NewProductsScreen, PhonesScreen } from './phones/PhonesScreens'
import { ScanQrScreen } from './phones/QrScanner'
import { SyncReminder, SyncScreen } from './phones/SyncScreens'
import { shopQueryClient } from './queryClient'
import { ShopPackageScreen } from './PackageScreens'
import { ShopBackupScreen, ShopReportsScreen } from './ReportsBackupScreens'
import { useShopSession } from './sessionContext'
import { CategoriesScreen, EditProductScreen } from '../../screens/CatalogScreens'
import { ShopSettingsScreen } from './SettingsScreens'

/**
 * The signed-in phone-only shop (ADR 0020, stages 2–5). The server mode's own screens (billing, products, stock,
 * customers, bills, dashboard) are used as they are: their /api/v1 requests are answered on the phone by the shop
 * engine (localApi.ts), with the permissions worked out on the phone. The shop's own pages (people, roles, settings,
 * reports, backup, licence) are added around them.
 */
const Stack = createNativeStackNavigator<RootStackParamList>()
const Tab = createBottomTabNavigator<TabParamList>()

/** On the owner's phone: how many products added on staff phones wait for approval (0 elsewhere). */
function useWaitingCount(): number {
  const session = useShopSession()
  const approves = session.place === 'main' && session.can({ feature: 'PRODUCTS', permission: 'products.manage' })
  const waiting = useQuery({
    queryKey: ['shop', 'products', 'waiting'],
    queryFn: () => api.getJson<WaitingProduct[]>('/api/v1/shop/products/waiting'),
    enabled: approves,
    staleTime: 60_000,
  })
  return approves ? (waiting.data?.length ?? 0) : 0
}

export function ShopWorkspace() {
  const session = useShopSession()
  const context = session.context!
  const { handler, place } = session
  // The engine answers for whoever is signed in now (on a live phone, the owner's phone does). Set before the screens
  // below make their first request.
  if (place !== 'live') setEngineActor(context)
  if (localHandler() !== handler) setLocalHandler(handler, place)
  // The shop's own words (ADR 0032), from the business type in its licence.
  useBusinessWords(context.tenant?.businessType)

  useEffect(() => {
    setLocalHandler(handler, place)
    return () => {
      // Signed out: nothing of this person stays in the screens' memory.
      setLocalHandler(null)
      setEngineActor(null)
      shopQueryClient.clear()
    }
  }, [handler, place])

  // Pictures from older versions made smaller, once per phone (design 10 §4.9). A live phone keeps none of its own.
  useEffect(() => {
    if (place === 'live') return
    void shrinkOldPicturesOnce()
    // It stops when the app leaves the screen; it carries on when the app comes back.
    return onAppActive(() => void shrinkOldPicturesOnce())
  }, [place])

  // New permissions (a role changed, the licence stopped or started again): every screen asks again.
  useEffect(() => {
    void shopQueryClient.invalidateQueries()
  }, [context])

  const auth = useMemo<AuthValue>(
    () => ({
      state: { status: 'signedIn', context, offline: false },
      signIn: async () => undefined,
      changePassword: session.changePassword,
      signOut: session.signOut,
      reloadContext: session.reload,
      unlock: async () => ({ ok: false, attemptsLeft: 0 }),
      unlockWithFingerprint: async () => false,
      can: session.can,
    }),
    [context, session],
  )

  return (
    <AuthContext.Provider value={auth}>
      <BillProvider>
        {place === 'main' ? <MainPhoneLink /> : null}
        <LookNavigation>
          <ShopStack />
        </LookNavigation>
      </BillProvider>
    </AuthContext.Provider>
  )
}

function ShopTabs() {
  const t = useT()
  const session = useShopSession()
  const { can } = session
  const stockBadge = useStockBadge()
  const waiting = useWaitingCount()
  // Bill sits in the middle as the round ₹ button.
  return (
    <Tab.Navigator screenOptions={tabBarBase}>
      <Tab.Screen name="Home" component={ShopHomeScreen} options={{ title: session.business?.displayName ?? t('Home'), tabBarLabel: t('Home'), tabBarIcon: tabIcon('home') }} />
      {can({ feature: 'PRODUCTS', permission: 'products.view' }) && (
        <Tab.Screen name="Products" component={ProductsScreen} options={{ title: t('Products & stock'), tabBarLabel: t('Stock'), tabBarIcon: tabIcon('stock'), tabBarBadge: stockBadge }} />
      )}
      {can({ feature: 'SALES', permission: 'sales.invoice.create' }) && (
        <Tab.Screen
          name="Bill"
          component={BillScreen}
          options={{ title: t('New bill'), tabBarLabel: t('Bill'), tabBarButton: (props) => <BillTabButton {...props} label={t('Bill')} /> }}
        />
      )}
      {can({ feature: 'CUSTOMERS', permission: 'customers.view' }) && (
        <Tab.Screen name="Customers" component={CustomersScreen} options={{ title: t('Customers'), tabBarIcon: tabIcon('customers') }} />
      )}
      <Tab.Screen name="More" component={ShopMoreScreen} options={{ title: t('More'), tabBarIcon: tabIcon('more'), tabBarBadge: waiting || undefined }} />
    </Tab.Navigator>
  )
}

function ShopStack() {
  const t = useT()
  return (
    <Stack.Navigator screenOptions={{ headerTintColor: colors.primary, headerTitleStyle: { color: colors.text }, contentStyle: { backgroundColor: colors.background } }}>
      <Stack.Screen name="Tabs" component={ShopTabs} options={{ headerShown: false }} />
      <Stack.Screen name="Product" component={ProductScreen} options={({ route }) => ({ title: route.params.name })} />
      <Stack.Screen name="AddProduct" component={AddProductScreen} options={{ title: t('Add product') }} />
      <Stack.Screen name="EditProduct" component={EditProductScreen} options={({ route }) => ({ title: route.params.name })} />
      <Stack.Screen name="RecordStock" component={RecordStockScreen} options={{ title: t('Record stock') }} />
      <Stack.Screen name="Customer" component={CustomerScreen} options={({ route }) => ({ title: route.params.name })} />
      <Stack.Screen name="PickCustomer" component={PickCustomerScreen} options={{ title: t('Choose customer'), presentation: 'modal' }} />
      <Stack.Screen name="Cart" component={CartScreen} options={{ title: t('Bill') }} />
      <Stack.Screen name="Payment" component={PaymentScreen} options={{ title: t('Payment'), animation: 'slide_from_bottom' }} />
      <Stack.Screen name="Invoice" component={InvoiceScreen} options={{ title: t('Bill') }} />
      <Stack.Screen name="Invoices" component={InvoicesScreen} options={{ title: t('Recent bills') }} />
      <Stack.Screen name="Scan" component={ScanScreen} options={{ headerShown: false, presentation: 'fullScreenModal' }} />
      <Stack.Screen name="ShopUsers" component={ShopUsersScreen} options={{ title: t('Users') }} />
      <Stack.Screen name="ShopUser" component={ShopUserScreen} options={({ route }) => ({ title: route.params.name })} />
      <Stack.Screen name="ShopRoles" component={ShopRolesScreen} options={{ title: t('Roles') }} />
      <Stack.Screen name="ShopRole" component={ShopRoleScreen} options={({ route }) => ({ title: route.params?.code ? t('Role') : t('New role') })} />
      <Stack.Screen name="ShopSettings" component={ShopSettingsScreen} options={{ title: t('Shop settings') }} />
      <Stack.Screen name="Categories" component={CategoriesScreen} options={{ title: t('Categories') }} />
      <Stack.Screen name="ShopReports" component={ShopReportsScreen} options={{ title: t('Reports') }} />
      <Stack.Screen name="ShopBackup" component={ShopBackupScreen} options={{ title: t('Backup') }} />
      <Stack.Screen name="ShopPackage" component={ShopPackageScreen} options={{ title: t('Export or import package') }} />
      <Stack.Screen name="ShopLicence" component={ShopLicenceScreen} options={{ title: t('Licence') }} />
      <Stack.Screen name="ShopChangePassword" component={ChangePasswordScreen} options={{ title: t('Change password') }} />
      <Stack.Screen name="ShopPhones" component={PhonesScreen} options={{ title: t('Phones') }} />
      <Stack.Screen name="ShopAddPhone" component={AddPhoneScreen} options={{ title: t('Add a phone') }} />
      <Stack.Screen name="ShopNewProducts" component={NewProductsScreen} options={{ title: t('New products') }} />
      <Stack.Screen name="ShopSync" component={SyncScreen} options={{ title: t('Sync with owner’s phone') }} />
      <Stack.Screen name="ShopScanQr" component={ScanQrScreen} options={{ headerShown: false, presentation: 'fullScreenModal' }} />
    </Stack.Navigator>
  )
}

/** The licence banner and the backup reminder above the dashboard. */
function ShopHomeScreen() {
  const t = useT()
  const session = useShopSession()
  const navigation = useNavigation()
  // On the owner's phone: products added on staff phones that wait for approval show under "Needs attention".
  const count = useWaitingCount()
  const attention: AttentionItem[] = count
    ? [{ key: 'waiting', tone: 'warning', icon: 'clock', title: t('{n} new products wait for you', { n: count }), detail: t('Added on staff phones. Approve them to sell.'), onPress: () => navigation.navigate('ShopNewProducts') }]
    : []
  return (
    <View style={styles.flex}>
      <LicenceBanner />
      {session.place === 'main' ? <BackupReminder /> : null}
      {session.place === 'sync' ? <SyncReminder /> : null}
      {session.can({ permission: 'dashboard.view' }) ? (
        <HomeScreen attention={attention} />
      ) : (
        <Screen>
          <Card>
            <Title>{t('Hello, {name}', { name: session.user?.fullName ?? '' })}</Title>
            <Muted>{session.business?.displayName ?? ''}</Muted>
          </Card>
        </Screen>
      )}
    </View>
  )
}

function BackupReminder() {
  const t = useT()
  const session = useShopSession()
  const navigation = useNavigation()
  const userId = session.user?.id ?? ''
  const info = useQuery({
    queryKey: ['shop', 'backup', 'reminder', userId],
    queryFn: async () => {
      const last = await lastBackupAt()
      return { owner: await isOwner(userId), last, days: last ? (Date.now() - Date.parse(last)) / 86_400_000 : Infinity }
    },
    staleTime: 60_000,
  })
  if (!info.data?.owner) return null
  const { last, days } = info.data
  if (days < BACKUP_REMINDER_DAYS) return null
  return (
    <View style={styles.reminder}>
      <Notice tone="warning" message={last ? t('Your last backup was {n} days ago. Save a backup now.', { n: Math.floor(days) }) : t('This shop has no backup yet. Save one now: a lost phone loses everything.')} />
      <Button label={t('Make a backup')} variant="outline" onPress={() => navigation.navigate('ShopBackup')} />
    </View>
  )
}

function ShopMoreScreen() {
  const t = useT()
  const session = useShopSession()
  const licence = useLicence()
  const language = useLanguage()
  const navigation = useNavigation()
  const [busy, setBusy] = useState(false)
  const { can, place } = session
  const main = place === 'main'
  const stopped = licence.state.stopped
  const morePhones = !!licence.entry?.features.some((f) => f === 'PHONE_LIVE' || f === 'PHONE_SYNC')

  return (
    <Screen>
      <Card>
        {/* People are changed on the owner's phone (design 11 §6), so the picture too; a staff phone gets it by sync. */}
        {session.user && session.context ? (
          main ? (
            <PhotoPicker
              userId={session.user.id}
              photoId={session.context.user.photoId}
              name={session.user.fullName}
              save={async (uri) => {
                await setUserPhoto(session.context!, session.user!.id, uri)
                await session.reload()
              }}
            />
          ) : (
            <Avatar userId={session.user.id} photoId={session.context.user.photoId} name={session.user.fullName} size={72} />
          )
        ) : null}
        <Title>{session.user?.fullName ?? ''}</Title>
        <Muted>{session.user?.userName ?? ''}</Muted>
        <Row label={t('Shop')} value={session.business?.displayName ?? ''} />
        {!main ? <Row label={t('This phone')} value={place === 'live' ? t('Staff phone, live over Wi-Fi') : t('Staff phone, syncs later')} /> : null}
        <ListItem title={t('Change password')} right="›" onPress={() => navigation.navigate('ShopChangePassword')} />
      </Card>

      {main && session.user ? <OwnerEmailCard userId={session.user.id} /> : null}

      {place === 'sync' ? (
        <Card>
          <ListItem title={t('Sync with owner’s phone')} subtitle={t('Send your bills, get the new prices and stock')} right="›" onPress={() => navigation.navigate('ShopSync')} />
        </Card>
      ) : null}

      <Card>
        {can({ feature: 'SALES', permission: 'sales.view' }) && <ListItem title={t('Recent bills')} subtitle={t('Find a bill, see it again, send it')} right="›" onPress={() => navigation.navigate('Invoices')} />}
        {can({ permission: 'reports.view' }) && <ListItem title={t('Reports')} subtitle={main ? t('Sales, GST, profit, stock and dues') : t('This phone’s sales and dues')} right="›" onPress={() => navigation.navigate('ShopReports')} />}
        {/* Products, people and settings are changed on the owner's phone (design 11 §6). */}
        {main && can({ feature: 'PRODUCTS', permission: 'products.view' }) && <ListItem title={t('Categories')} subtitle={t('Groups of products, the tabs of the billing screen')} right="›" onPress={() => navigation.navigate('Categories')} />}
        {main && can({ permission: 'users.view' }) && <ListItem title={t('Users and roles')} subtitle={t('Who can sign in, and what they may do')} right="›" onPress={() => navigation.navigate('ShopUsers')} />}
        {main && can({ permission: 'settings.view' }) && <ListItem title={t('Shop settings')} subtitle={t('Shop details, GST, billing and stock')} right="›" onPress={() => navigation.navigate('ShopSettings')} />}
        {main && morePhones && can({ permission: 'users.view' }) && <ListItem title={t('Phones')} subtitle={t('Staff phones, syncing, new products to approve')} right="›" onPress={() => navigation.navigate('ShopPhones')} />}
        {main ? <ListItem title={t('Backup')} subtitle={t('Save all shop data to a file, or bring it back')} right="›" onPress={() => navigation.navigate('ShopBackup')} /> : null}
        {main && (can({ permission: 'shop.package.export' }) || can({ permission: 'shop.package.import' })) ? (
          <ListItem
            title={can({ permission: 'shop.package.export' }) ? (can({ permission: 'shop.package.import' }) ? t('Export or import package') : t('Export package')) : t('Import package')}
            subtitle={t('The whole shop in one .zip file, for this phone or a new one')}
            right="›"
            onPress={() => navigation.navigate('ShopPackage')}
          />
        ) : null}
        <ListItem title={t('Licence')} subtitle={stopped ? t('Stopped') : t('Active')} right="›" onPress={() => navigation.navigate('ShopLicence')} />
      </Card>

      <Card>
        <Chips label={t('Language')} options={languages.map((l) => ({ value: l.code, label: l.name }))} value={language} onChange={(value) => void session.chooseLanguage(value)} />
        <Muted>{t('The language of the screens, for you only.')}</Muted>
      </Card>

      <LookSettings />

      <Button
        label={t('Sign out')}
        variant="danger"
        busy={busy}
        onPress={async () => {
          setBusy(true)
          await session.signOut()
        }}
      />

      <SwitchCard leave={session.signOut} />
      <TestOnlyShopCard />
    </Screen>
  )
}

function ShopLicenceScreen() {
  const t = useT()
  const licence = useLicence()
  const [refreshing, setRefreshing] = useState(false)
  const entry = licence.entry
  const stopped = licence.state.stopped
  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true)
        await licence.checkNow()
        setRefreshing(false)
      }}
    >
      <LicenceBanner />
      <Card>
        <Badge label={stopped ? t('Stopped') : t('Active')} tone={stopped ? 'danger' : 'success'} />
        {stopped ? <Muted>{stopMessage(stopped, t, entry?.checkInDays, entry?.activeUntil)}</Muted> : null}
        <Row label={t('Last checked')} value={formatDateTime(licence.memory.checkedInAt)} />
        {licence.state.checkInBy && !stopped ? <Row label={t('Connect to the internet before')} value={formatDateTime(licence.state.checkInBy)} /> : null}
        {entry ? <Row label={t('Check at least every')} value={t('{n} days', { n: entry.checkInDays })} /> : null}
        {entry?.activeUntil ? <Row label={t('Licence ends')} value={formatDate(entry.activeUntil)} /> : null}
        {entry ? <Row label={t('Business type')} value={t(businessTypes.find((b) => b.code === entry.businessType)?.name ?? 'General shop')} /> : null}
        <CodeBox label={t('This phone’s code')} code={licence.phoneCode} shareMessage={t('Smart Inventory phone code: {code}', { code: licence.phoneCode })} />
        {licence.lastError ? <ErrorBox message={t(licence.lastError)} /> : null}
        <Button label={t('Check now')} variant="outline" busy={licence.checking} onPress={() => void licence.checkNow()} />
      </Card>
      {entry?.message ? <Notice message={entry.message} /> : null}
    </Screen>
  )
}

function PasswordForm({ onDone }: { onDone: () => void | Promise<void> }) {
  const t = useT()
  const session = useShopSession()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <Card>
      <Field label={t('Current password')} value={current} onChangeText={setCurrent} secureTextEntry />
      <Field label={t('New password')} value={next} onChangeText={setNext} secureTextEntry hint={t('At least {n} characters.', { n: MIN_PASSWORD })} />
      <Field label={t('New password again')} value={again} onChangeText={setAgain} secureTextEntry />
      <ErrorBox message={error} />
      <Button
        label={t('Change password')}
        busy={busy}
        onPress={async () => {
          if (passwordProblem(next)) return setError(t('Use at least {n} characters.', { n: MIN_PASSWORD }))
          if (next !== again) return setError(t('The two passwords are not the same.'))
          if (!session.user) return
          setBusy(true)
          setError(null)
          try {
            await session.changePassword(current, next)
            await onDone()
          } catch (e) {
            setError(e instanceof Error ? t(e.message) : String(e))
            setBusy(false)
          }
        }}
      />
    </Card>
  )
}

function ChangePasswordScreen() {
  const navigation = useNavigation()
  return (
    <Screen>
      <PasswordForm onDone={() => navigation.goBack()} />
    </Screen>
  )
}

/** Signed in with a temporary password from the owner: a new one is chosen before anything else. */
export function ForcedPasswordScreen() {
  const t = useT()
  const session = useShopSession()
  return (
    <Page title={t('Choose your own password')} subtitle={t('You signed in with a temporary password. Choose a new one that only you know.')}>
      <PasswordForm onDone={session.reload} />
      <Button label={t('Sign out')} variant="outline" onPress={() => void session.signOut()} />
    </Page>
  )
}

const styles = sheet(() => ({
  flex: { flex: 1 },
  reminder: { paddingHorizontal: space.lg, paddingTop: space.sm, gap: space.sm },
}))
