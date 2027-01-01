import { formatDate, formatDateTime } from '@ims/shared'
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { useFocusEffect, useNavigation } from '@react-navigation/native'
import { createNativeStackNavigator, type NativeStackNavigationProp } from '@react-navigation/native-stack'
import { useCallback, useEffect, useState } from 'react'
import { Linking, Switch } from 'react-native'
import { useT } from '../../i18n'
import { LanguageChooser } from '../../LanguageChooser'
import { LookSettings } from '../../LookSettings'
import { LookNavigation } from '../../LookNavigation'
import { backdrop, colors } from '../../theme'
import { tabBarBase, tabIcon } from '../../tabOptions'
import { Badge, Button, Card, Empty, ErrorBox, Field, ListItem, Loading, Muted, Notice, Row, Screen, Title } from '../../ui'
import { useAppMode } from '../modeContext'
import { SwitchCard } from '../appSwitch'
import { MyShopCard } from '../ownerSwitch'
import { Page, TextLink } from '../widgets'
import { AppValues } from './AppValues'
import { AppUpdateScreen, HostBackupScreen, PlanScreen, ShopScreen } from './HostEditors'
import {
  bringBackAppKey,
  defaultCheckInDays,
  keysMatchApp,
  fingerprintReady,
  githubBackupState,
  hostFingerprintOn,
  hostIsSetUp,
  hostKeys,
  lastHostBackupAt,
  listPlans,
  listShops,
  onPublishChange,
  publishNow,
  publishState,
  replaceGithubToken,
  setDefaultCheckInDays,
  setHostFingerprint,
  unlockHost,
  unlockHostWithFingerprint,
  type GithubBackupState,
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

  if (setUp === null) return <Loading kind="spinner" />
  // Stopped half-way through the set-up: start it again.
  if (!setUp) return <HostSetUpScreen onCancel={() => void setMode('start')} onDone={() => setSetUp(true)} />
  if (!unlocked) return <HostUnlock onUnlock={() => setUnlocked(true)} />

  return (
    <LookNavigation>
      <HostNavigator />
    </LookNavigation>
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
      <SwitchCard />
    </Page>
  )
}

function HostTabs() {
  const t = useT()
  return (
    <Tab.Navigator screenOptions={tabBarBase}>
      <Tab.Screen name="Shops" component={ShopsScreen} options={{ title: t('Shops'), tabBarIcon: tabIcon('businesses') }} />
      <Tab.Screen name="Plans" component={PlansScreen} options={{ title: t('Plans'), tabBarIcon: tabIcon('bills') }} />
      <Tab.Screen name="More" component={HostMoreScreen} options={{ title: t('More'), tabBarIcon: tabIcon('more') }} />
    </Tab.Navigator>
  )
}

function HostNavigator() {
  const t = useT()
  return (
    <Stack.Navigator screenOptions={{ headerTintColor: colors.primary, headerTitleStyle: { color: colors.text }, contentStyle: backdrop(), headerStyle: { backgroundColor: colors.bar } }}>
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

/**
 * Shown when this phone's owner key is not the one the app was built with (a new set-up after the app was put on
 * again): shops cannot see any change. One tap brings the right key back from GitHub and keeps shops added here.
 */
function WrongKeyCard({ onFixed }: { onFixed: () => void }) {
  const t = useT()
  const [wrong, setWrong] = useState(false)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useFocusEffect(
    useCallback(() => {
      void keysMatchApp().then((match) => setWrong(!match))
    }, []),
  )

  if (!wrong) return null
  return (
    <Card>
      <Title>{t('Shops cannot see your changes')}</Title>
      <ErrorBox message={t('This phone has a new app owner key, not the one this app was built with. Bring your old key back from GitHub. Shops you added here are kept.')} />
      <Field label={t('Backup password')} value={password} onChangeText={setPassword} secureTextEntry hint={t('The backup password you had before the app was put on again.')} />
      <ErrorBox message={error} />
      <Button
        label={t('Bring back my key')}
        busy={busy}
        onPress={async () => {
          setBusy(true)
          setError(null)
          try {
            await bringBackAppKey(password)
            setWrong(false)
            onFixed()
          } catch (e) {
            setError(e instanceof Error ? t(e.message) : String(e))
          } finally {
            setBusy(false)
          }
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

  const load = useCallback(() => {
    void listShops().then(setShops)
    void listPlans().then((list) => setPlans(new Map(list.map((p) => [p.code, p]))))
  }, [])
  useFocusEffect(load)

  if (!shops) return <Loading />
  return (
    <Screen>
      <WrongKeyCard onFixed={load} />
      <PublishBar />
      <Button label={t('Add shop')} onPress={() => navigation.navigate('Shop', { id: null })} />
      {shops.length === 0 ? <Empty icon="businesses" message={t('No shops yet. Tap Add shop, type the shop’s name, and send the shop its activation code.')} /> : null}
      <Card>
        {shops.map((shop) => {
          const status = statusOf(shop, t)
          return (
            <ListItem
              key={shop.id}
              title={shop.name}
              subtitle={[shop.phoneCode || t('Any phone'), plans.get(shop.planCode)?.name ?? shop.planCode, shop.activeUntil ? t('until {date}', { date: formatDate(shop.activeUntil) }) : null].filter(Boolean).join(' · ')}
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

/** Puts in a new GitHub key when the old one expired or was deleted ("GitHub did not accept the key"). */
function GithubKeyCard({ onSaved }: { onSaved: () => void }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  return (
    <Card>
      <Title>{t('GitHub key')}</Title>
      <Muted>{t('If you see "GitHub did not accept the key", the key has ended or was deleted. Make a new one on github.com (Gists: Read and write) and paste it here.')}</Muted>
      {done ? <Notice tone="success" message={t('New GitHub key saved. The licence list is published.')} /> : null}
      {open ? (
        <>
          <TextLink label={t('Open GitHub tokens')} onPress={() => void Linking.openURL('https://github.com/settings/personal-access-tokens/new')} />
          <Field label={t('New GitHub key')} value={token} onChangeText={setToken} autoCapitalize="none" autoCorrect={false} secureTextEntry />
          <ErrorBox message={error} />
          <Button
            label={t('Save key')}
            busy={busy}
            onPress={async () => {
              setBusy(true)
              setError(null)
              try {
                await replaceGithubToken(token)
                setDone(true)
                setOpen(false)
                setToken('')
                onSaved()
              } catch (e) {
                setError(e instanceof Error ? t(e.message) : String(e))
              } finally {
                setBusy(false)
              }
            }}
          />
          <Button label={t('Cancel')} variant="outline" disabled={busy} onPress={() => setOpen(false)} />
        </>
      ) : (
        <Button
          label={t('Change GitHub key')}
          variant="outline"
          onPress={() => {
            setOpen(true)
            setDone(false)
          }}
        />
      )}
    </Card>
  )
}

function HostMoreScreen() {
  const t = useT()
  const navigation = useNavigation<HostNavigation>()
  const publish = usePublishState()
  const [keys, setKeys] = useState<HostKeys | null>(null)
  const [days, setDays] = useState('')
  const [lastBackup, setLastBackup] = useState<string | null>(null)
  const [github, setGithub] = useState<GithubBackupState | null>(null)
  const [fingerprint, setFingerprint] = useState(false)
  const [canFingerprint, setCanFingerprint] = useState(false)
  const [saved, setSaved] = useState(false)

  useFocusEffect(
    useCallback(() => {
      void hostKeys().then(setKeys)
      void defaultCheckInDays().then((d) => setDays(String(d)))
      void lastHostBackupAt().then(setLastBackup)
      void githubBackupState().then(setGithub)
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

      <GithubKeyCard onSaved={() => void githubBackupState().then(setGithub)} />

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
        {github?.on ? (
          <Row label={t('GitHub backup')} value={github.lastSavedAt ? t('On · {date}', { date: formatDateTime(github.lastSavedAt) }) : t('On')} />
        ) : github ? (
          <Notice tone="warning" message={t('The GitHub backup is off. Turn it on, so an app removed by mistake loses nothing.')} />
        ) : null}
        {github?.on && github.lastError ? <Notice tone="warning" message={t('The last copy could not be saved: {reason}', { reason: t(github.lastError) })} /> : null}
        {lastBackup ? <Muted>{t('Last backup text: {date}', { date: formatDateTime(lastBackup) })}</Muted> : null}
        <ListItem title={t('Back up host')} subtitle={t('GitHub backup, or backup text to keep yourself')} right="›" onPress={() => navigation.navigate('HostBackup')} />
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

      <Card>{keys ? <AppValues keys={keys} /> : <Loading kind="lines" />}</Card>

      <Card>
        <LanguageChooser signedIn={false} />
      </Card>

      <LookSettings />

      <SwitchCard />
      <MyShopCard />
    </Screen>
  )
}
