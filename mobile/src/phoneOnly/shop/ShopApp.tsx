import { formatDate, formatDateTime, languages } from '@ims/shared'
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { NavigationContainer, useNavigation } from '@react-navigation/native'
import { createNativeStackNavigator, type NativeStackNavigationProp } from '@react-navigation/native-stack'
import { useState } from 'react'
import { Text } from 'react-native'
import { useLanguage, useT } from '../../i18n'
import { colors } from '../../theme'
import { Badge, Button, Card, Chips, ErrorBox, Field, ListItem, Loading, Muted, Notice, Row, Screen, Title } from '../../ui'
import { TestOnlyShopCard } from '../testOnly'
import { CodeBox } from '../widgets'
import { changeOwnPassword, MIN_PASSWORD, passwordProblem } from './identity'
import { LicenceBanner } from './LicenceBanner'
import { useLicence } from './licenceContext'
import { LicenceProvider } from './LicenceProvider'
import { stopMessage } from './licenceText'
import { ShopSessionProvider } from './session'
import { useShopSession } from './sessionContext'
import { ShopSetUpScreen, ShopSignInScreen } from './SetUpScreens'

/**
 * The phone-only shop (ADR 0020). Stage 1: set-up, sign-in, the licence and the account. Products, stock, billing and
 * customers come in the next stages, on the same tabs.
 */
type ShopStackParams = {
  Tabs: undefined
  ChangePassword: undefined
}
type ShopTabParams = {
  Home: undefined
  More: undefined
}

const Stack = createNativeStackNavigator<ShopStackParams>()
const Tab = createBottomTabNavigator<ShopTabParams>()

export function ShopApp() {
  return (
    <LicenceProvider>
      <ShopSessionProvider>
        <NavigationContainer>
          <ShopNavigator />
        </NavigationContainer>
      </ShopSessionProvider>
    </LicenceProvider>
  )
}

function TabIcon({ symbol, color }: { symbol: string; color: string }) {
  return <Text style={{ color, fontSize: 18, fontWeight: '700' }}>{symbol}</Text>
}

function ShopTabs() {
  const t = useT()
  return (
    <Tab.Navigator screenOptions={{ tabBarActiveTintColor: colors.primary, tabBarInactiveTintColor: colors.muted, headerTitleStyle: { fontWeight: '700' } }}>
      <Tab.Screen name="Home" component={ShopHomeScreen} options={{ title: t('Home'), tabBarIcon: ({ color }) => <TabIcon symbol="⌂" color={color} /> }} />
      <Tab.Screen name="More" component={ShopMoreScreen} options={{ title: t('More'), tabBarIcon: ({ color }) => <TabIcon symbol="≡" color={color} /> }} />
    </Tab.Navigator>
  )
}

function ShopNavigator() {
  const t = useT()
  const session = useShopSession()
  const licence = useLicence()
  if (session.status === 'starting' || !licence.ready) return <Loading />

  return (
    <Stack.Navigator screenOptions={{ headerTintColor: colors.primary, headerTitleStyle: { color: colors.text }, contentStyle: { backgroundColor: colors.background } }}>
      {session.status === 'setUp' ? (
        <Stack.Screen name="Tabs" component={ShopSetUpScreen} options={{ headerShown: false }} />
      ) : session.status === 'signedOut' ? (
        <Stack.Screen name="Tabs" component={ShopSignInScreen} options={{ headerShown: false }} />
      ) : (
        <>
          <Stack.Screen name="Tabs" component={ShopTabs} options={{ headerShown: false }} />
          <Stack.Screen name="ChangePassword" component={ChangePasswordScreen} options={{ title: t('Change password') }} />
        </>
      )}
    </Stack.Navigator>
  )
}

function ShopHomeScreen() {
  const t = useT()
  const session = useShopSession()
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
        <Title>{session.business?.displayName ?? ''}</Title>
        <Muted>{t('Hello, {name}', { name: session.user?.fullName ?? '' })}</Muted>
        <Row label={t('Licence')} value={stopped ? t('Stopped') : t('Active')} />
        {licence.state.checkInBy && !stopped ? <Row label={t('Connect to the internet before')} value={formatDateTime(licence.state.checkInBy)} /> : null}
        {entry?.activeUntil ? <Row label={t('Licence ends')} value={formatDate(entry.activeUntil)} /> : null}
        <Row label={t('Last checked')} value={formatDateTime(licence.memory.checkedInAt)} />
      </Card>
      {entry?.message ? <Notice message={entry.message} /> : null}
      <Card>
        <Title>{t('Everything stays on this phone')}</Title>
        <Muted>{t('This shop works without a server. Your data is kept only on this phone, so save a backup often.')}</Muted>
        <Muted>{t('Products, stock, billing and customers come in the next updates of this app.')}</Muted>
      </Card>
    </Screen>
  )
}

function ShopMoreScreen() {
  const t = useT()
  const session = useShopSession()
  const licence = useLicence()
  const language = useLanguage()
  const navigation = useNavigation<NativeStackNavigationProp<ShopStackParams>>()
  const [busy, setBusy] = useState(false)
  const stopped = licence.state.stopped

  return (
    <Screen>
      <Card>
        <Title>{session.user?.fullName ?? ''}</Title>
        <Muted>{session.user?.userName ?? ''}</Muted>
        <Row label={t('Shop')} value={session.business?.displayName ?? ''} />
        <ListItem title={t('Change password')} right="›" onPress={() => navigation.navigate('ChangePassword')} />
      </Card>

      <Card>
        <Chips label={t('Language')} options={languages.map((l) => ({ value: l.code, label: l.name }))} value={language} onChange={(value) => void session.chooseLanguage(value)} />
        <Muted>{t('The language of the screens, for you only.')}</Muted>
      </Card>

      <Card>
        <Title>{t('Licence')}</Title>
        <Badge label={stopped ? t('Stopped') : t('Active')} tone={stopped ? 'danger' : 'success'} />
        {stopped ? <Muted>{stopMessage(stopped, t, licence.entry?.checkInDays, licence.entry?.activeUntil)}</Muted> : null}
        <Row label={t('Last checked')} value={formatDateTime(licence.memory.checkedInAt)} />
        {licence.entry ? <Row label={t('Check at least every')} value={t('{n} days', { n: licence.entry.checkInDays })} /> : null}
        <CodeBox label={t('This phone’s code')} code={licence.phoneCode} shareMessage={t('Smart Inventory phone code: {code}', { code: licence.phoneCode })} />
        {licence.lastError ? <ErrorBox message={t(licence.lastError)} /> : null}
        <Button label={t('Check now')} variant="outline" busy={licence.checking} onPress={() => void licence.checkNow()} />
      </Card>

      <Button
        label={t('Sign out')}
        variant="danger"
        busy={busy}
        onPress={async () => {
          setBusy(true)
          await session.signOut()
        }}
      />

      <TestOnlyShopCard />
    </Screen>
  )
}

function ChangePasswordScreen() {
  const t = useT()
  const session = useShopSession()
  const navigation = useNavigation()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  return (
    <Screen>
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
              await changeOwnPassword(session.user.id, current, next)
              navigation.goBack()
            } catch (e) {
              setError(e instanceof Error ? t(e.message) : String(e))
            } finally {
              setBusy(false)
            }
          }}
        />
      </Card>
    </Screen>
  )
}
