import { formatDate, formatDateTime } from '@ims/shared'
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { NavigationContainer, useFocusEffect, useNavigation } from '@react-navigation/native'
import { createNativeStackNavigator, type NativeStackNavigationProp } from '@react-navigation/native-stack'
import { useCallback, useEffect, useState } from 'react'
import { Switch, Text } from 'react-native'
import { useT } from '../../i18n'
import { LanguageChooser } from '../../LanguageChooser'
import { colors } from '../../theme'
import { Badge, Button, Card, Empty, ErrorBox, Field, ListItem, Loading, Muted, Notice, Row, Screen, Title } from '../../ui'
import { useAppMode } from '../modeContext'
import { MyShopCard, OpenMyShopLink } from '../ownerSwitch'
import { Page } from '../widgets'
import { AppValues } from './AppValues'
import { AppUpdateScreen, HostBackupScreen, PlanScreen, ShopScreen } from './HostEditors'
import {
  defaultCheckInDays,
  fingerprintReady,
  hostFingerprintOn,
  hostIsSetUp,
  hostKeys,
  lastHostBackupAt,
  listPlans,
  listShops,
  onPublishChange,
  publishNow,
  publishState,
  setDefaultCheckInDays,
  setHostFingerprint,
  unlockHost,
  unlockHostWithFingerprint,
  type HostKeys,
  type HostPlan,
  type HostShop,
  type PublishState,
} from './store'
import { HostSetUpScreen } from './HostSetUp'

/** The app owner's phone (design 10 §5): Shops, Plans and More, behind the host password. */
export type HostStackParams = {
  Tabs: undefined
  Shop: { id: string | null }
  Plan: { code: string | null }
  AppUpdate: undefined
  HostBackup: undefined
}
type HostTabParams = {
  Shops: undefined
  Plans: undefined
  More: undefined
}

export type HostNavigation = NativeStackNavigationProp<HostStackParams>

const Stack = createNativeStackNavigator<HostStackParams>()
const Tab = createBottomTabNavigator<HostTabParams>()

export function HostApp() {
  const { setMode } = useAppMode()
  const [setUp, setSetUp] = useState<boolean | null>(null)
  const [unlocked, setUnlocked] = useState(false)

  useEffect(() => {
    void hostIsSetUp().then(setSetUp)
  }, [])

  if (setUp === null) return <Loading />
  // Stopped half-way through the set-up: start it again.
  if (!setUp) return <HostSetUpScreen onCancel={() => void setMode('start')} onDone={() => setSetUp(true)} />
  if (!unlocked) return <HostUnlock onUnlock={() => setUnlocked(true)} />

  return (
    <NavigationContainer>
      <HostNavigator />
    </NavigationContainer>
  )
}

function HostUnlock({ onUnlock }: { onUnlock: () => void }) {
  const t = useT()
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fingerprint, setFingerprint] = useState(false)

  const tryFingerprint = useCallback(async () => {
    if (await unlockHostWithFingerprint()) onUnlock()
  }, [onUnlock])

  useEffect(() => {
    void hostFingerprintOn().then((on) => {
      setFingerprint(on)
      if (on) void tryFingerprint()
    })
  }, [tryFingerprint])

  return (
    <Page title={t('App owner')} subtitle={t('Type your app owner password.')}>
      <Card>
        <Field label={t('Password')} value={password} onChangeText={setPassword} secureTextEntry />
        <ErrorBox message={error} />
        <Button
          label={t('Open')}
          busy={busy}
          onPress={async () => {
            setBusy(true)
            setError(null)
            if (await unlockHost(password)) onUnlock()
            else {
              setError(t('The password is wrong.'))
              setBusy(false)
            }
          }}
        />
        {fingerprint ? <Button label={t('Use fingerprint')} variant="outline" onPress={() => void tryFingerprint()} /> : null}
      </Card>
      <OpenMyShopLink />
    </Page>
  )
}

function TabIcon({ symbol, color }: { symbol: string; color: string }) {
  return <Text style={{ color, fontSize: 18, fontWeight: '700' }}>{symbol}</Text>
}

function HostTabs() {
  const t = useT()
  return (
    <Tab.Navigator screenOptions={{ tabBarActiveTintColor: colors.primary, tabBarInactiveTintColor: colors.muted, headerTitleStyle: { fontWeight: '700' } }}>
      <Tab.Screen name="Shops" component={ShopsScreen} options={{ title: t('Shops'), tabBarIcon: ({ color }) => <TabIcon symbol="▦" color={color} /> }} />
      <Tab.Screen name="Plans" component={PlansScreen} options={{ title: t('Plans'), tabBarIcon: ({ color }) => <TabIcon symbol="☰" color={color} /> }} />
      <Tab.Screen name="More" component={HostMoreScreen} options={{ title: t('More'), tabBarIcon: ({ color }) => <TabIcon symbol="≡" color={color} /> }} />
    </Tab.Navigator>
  )
}

function HostNavigator() {
  const t = useT()
  return (
    <Stack.Navigator screenOptions={{ headerTintColor: colors.primary, headerTitleStyle: { color: colors.text }, contentStyle: { backgroundColor: colors.background } }}>
      <Stack.Screen name="Tabs" component={HostTabs} options={{ headerShown: false }} />
      <Stack.Screen name="Shop" component={ShopScreen} options={({ route }) => ({ title: route.params.id ? t('Shop') : t('Add shop') })} />
      <Stack.Screen name="Plan" component={PlanScreen} options={({ route }) => ({ title: route.params.code ? t('Edit plan') : t('New plan') })} />
      <Stack.Screen name="AppUpdate" component={AppUpdateScreen} options={{ title: t('App update') }} />
      <Stack.Screen name="HostBackup" component={HostBackupScreen} options={{ title: t('Host backup') }} />
    </Stack.Navigator>
  )
}

/** Whether the shops' list in the gist is up to date, with Publish now when it is not. */
function usePublishState(): PublishState | null {
  const [state, setState] = useState<PublishState | null>(null)
  useEffect(() => {
    const load = () => void publishState().then(setState)
    load()
    return onPublishChange(load)
  }, [])
  return state
}

function PublishBar() {
  const t = useT()
  const state = usePublishState()
  const [busy, setBusy] = useState(false)
  if (!state?.pending) return null
  return (
    <Card>
      <Notice tone="warning" message={t('Some changes are not published yet. Shops see them only after publishing.')} />
      {state.lastError ? <ErrorBox message={t(state.lastError)} /> : null}
      <Button
        label={t('Publish now')}
        busy={busy}
        onPress={async () => {
          setBusy(true)
          await publishNow().catch(() => undefined)
          setBusy(false)
        }}
      />
    </Card>
  )
}

function statusOf(shop: HostShop, t: ReturnType<typeof useT>): { label: string; tone: 'success' | 'danger' | 'warning' } {
  if (shop.status !== 'active') return { label: t('Switched off'), tone: 'danger' }
  if (shop.activeUntil && shop.activeUntil < new Date().toISOString().slice(0, 10)) return { label: t('Ended'), tone: 'danger' }
  return { label: t('Active'), tone: 'success' }
}

function ShopsScreen() {
  const t = useT()
  const navigation = useNavigation<HostNavigation>()
  const [shops, setShops] = useState<HostShop[] | null>(null)
  const [plans, setPlans] = useState<Map<string, HostPlan>>(new Map())

  useFocusEffect(
    useCallback(() => {
      void listShops().then(setShops)
      void listPlans().then((list) => setPlans(new Map(list.map((p) => [p.code, p]))))
    }, []),
  )

  if (!shops) return <Loading />
  return (
    <Screen>
      <PublishBar />
      <Button label={t('Add shop')} onPress={() => navigation.navigate('Shop', { id: null })} />
      {shops.length === 0 ? <Empty message={t('No shops yet. Ask a shop for its phone code, then add it here.')} /> : null}
      <Card>
        {shops.map((shop) => {
          const status = statusOf(shop, t)
          return (
            <ListItem
              key={shop.id}
              title={shop.name}
              subtitle={[shop.phoneCode, plans.get(shop.planCode)?.name ?? shop.planCode, shop.activeUntil ? t('until {date}', { date: formatDate(shop.activeUntil) }) : null].filter(Boolean).join(' · ')}
              right={<Badge label={status.label} tone={status.tone} />}
              onPress={() => navigation.navigate('Shop', { id: shop.id })}
            />
          )
        })}
      </Card>
    </Screen>
  )
}

function PlansScreen() {
  const t = useT()
  const navigation = useNavigation<HostNavigation>()
  const [plans, setPlans] = useState<HostPlan[] | null>(null)

  useFocusEffect(
    useCallback(() => {
      void listPlans().then(setPlans)
    }, []),
  )

  if (!plans) return <Loading />
  return (
    <Screen>
      <Card>
        {plans.map((plan) => (
          <ListItem
            key={plan.code}
            title={plan.isDefault ? t('{name} (default)', { name: plan.name }) : plan.name}
            subtitle={t('{n} features', { n: plan.features.length })}
            right="›"
            onPress={() => navigation.navigate('Plan', { code: plan.code })}
          />
        ))}
      </Card>
      <Button label={t('New plan')} variant="outline" onPress={() => navigation.navigate('Plan', { code: null })} />
    </Screen>
  )
}

function HostMoreScreen() {
  const t = useT()
  const navigation = useNavigation<HostNavigation>()
  const publish = usePublishState()
  const [keys, setKeys] = useState<HostKeys | null>(null)
  const [days, setDays] = useState('')
  const [lastBackup, setLastBackup] = useState<string | null>(null)
  const [fingerprint, setFingerprint] = useState(false)
  const [canFingerprint, setCanFingerprint] = useState(false)
  const [saved, setSaved] = useState(false)

  useFocusEffect(
    useCallback(() => {
      void hostKeys().then(setKeys)
      void defaultCheckInDays().then((d) => setDays(String(d)))
      void lastHostBackupAt().then(setLastBackup)
      void hostFingerprintOn().then(setFingerprint)
      void fingerprintReady().then(setCanFingerprint)
    }, []),
  )

  return (
    <Screen>
      <Card>
        <Title>{t('Licence list')}</Title>
        <Row label={t('Last published')} value={formatDateTime(publish?.lastPublishedAt)} />
        <ListItem title={t('App update notice')} subtitle={t('Tell shops a new version is ready')} right="›" onPress={() => navigation.navigate('AppUpdate')} />
      </Card>

      <Card>
        <Title>{t('New shops')}</Title>
        <Field
          label={t('Check-in days for new shops')}
          value={days}
          onChangeText={(value) => {
            setDays(value)
            setSaved(false)
          }}
          keyboardType="number-pad"
          maxLength={2}
          hint={t('From 1 to 90. Each shop can have its own.')}
        />
        {saved ? <Notice tone="success" message={t('Saved.')} /> : null}
        <Button
          label={t('Save')}
          variant="outline"
          onPress={async () => {
            await setDefaultCheckInDays(Number(days) || 7)
            setDays(String(await defaultCheckInDays()))
            setSaved(true)
          }}
        />
      </Card>

      <Card>
        <Title>{t('Host backup')}</Title>
        <Muted>{lastBackup ? t('Last backup: {date}', { date: formatDateTime(lastBackup) }) : t('No backup yet. Make one now and keep it safe.')}</Muted>
        <ListItem title={t('Back up host')} subtitle={t('The signing key, the GitHub key, shops and plans')} right="›" onPress={() => navigation.navigate('HostBackup')} />
        {canFingerprint ? (
          <ListItem
            title={t('Open with fingerprint')}
            right={
              <Switch
                value={fingerprint}
                onValueChange={async (on) => {
                  await setHostFingerprint(on)
                  setFingerprint(on)
                }}
              />
            }
          />
        ) : null}
      </Card>

      <Card>{keys ? <AppValues keys={keys} /> : <Loading />}</Card>

      <Card>
        <LanguageChooser signedIn={false} />
      </Card>

      <MyShopCard />
    </Screen>
  )
}
