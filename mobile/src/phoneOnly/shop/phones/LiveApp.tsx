import { isLanguage, languageStore, type MeContext } from '@ims/shared'
import { emptyLicenceMemory } from '@ims/shared/licence'
import { QueryClientProvider } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Alert } from 'react-native'
import { appIsActive, onAppActive } from '../../../appActive'
import { chooseLanguage, useT } from '../../../i18n'
import { Button, Card, ErrorBox, Field, Loading, Muted, Notice, Title } from '../../../ui'
import { SwitchCard } from '../../appSwitch'
import { useAppMode } from '../../modeContext'
import { Page, TextLink } from '../../widgets'
import type { ShopBusiness, SignedInUser } from '../identity'
import { LicenceContext, type LicenceValue } from '../licenceContext'
import { shopQueryClient } from '../queryClient'
import { ShopSessionContext, useShopSession, type ShopSessionValue } from '../sessionContext'
import { ForcedPasswordScreen, ShopWorkspace } from '../ShopWorkspace'
import { askMain, forgetLiveConfig, liveConfig, liveHandler, saveLiveConfig, type LiveConfig } from './live'
import { QrScanner } from './QrScanner'
import type { LiveLicence } from './role'
import { addressFromQr } from './staffPhone'

/**
 * A live staff phone (design 11 §4): no shop data of its own. It signs in through the owner's main phone and shows the
 * same shop screens, whose requests the main phone answers.
 */
export function LiveApp() {
  return (
    <QueryClientProvider client={shopQueryClient}>
      <LiveProvider>
        <LiveGate />
      </LiveProvider>
    </QueryClientProvider>
  )
}

const REFRESH_EVERY = 5 * 60_000

function businessOf(context: MeContext): ShopBusiness | null {
  const tenant = context.tenant
  if (!tenant) return null
  return {
    id: tenant.id,
    code: tenant.code,
    displayName: tenant.displayName,
    legalName: tenant.legalName,
    gstScheme: tenant.gstScheme as ShopBusiness['gstScheme'],
    gstin: null,
    stateCode: tenant.stateCode ?? null,
    addressLine1: null,
    city: null,
    postalCode: null,
    phone: null,
    currencyCode: tenant.currencyCode,
    timeZone: tenant.timeZone,
    createdAt: '',
  }
}

interface Signed {
  token: string
  user: SignedInUser
  context: MeContext
  licence: LiveLicence
}

function LiveProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<LiveConfig | null | undefined>(undefined)
  const [signed, setSigned] = useState<Signed | null>(null)
  const [checking, setChecking] = useState(false)
  const [lastError, setLastError] = useState<string | null>(null)

  useEffect(() => {
    void liveConfig().then(setConfig)
  }, [])

  const signedOut = useCallback(() => setSigned(null), [])

  const reload = useCallback(async () => {
    if (!config || !signed) return
    setChecking(true)
    try {
      const answer = await askMain(config, { type: 'session', token: signed.token })
      setSigned({ ...signed, user: answer.user as SignedInUser, context: answer.context as MeContext, licence: answer.licence! })
      setLastError(null)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (message === 'Sign in again.') setSigned(null)
      else setLastError(message)
    } finally {
      setChecking(false)
    }
  }, [config, signed])

  // The main phone's licence and the person's access, asked again now and then.
  useEffect(() => {
    if (!signed) return
    // Only while the app is on the screen (the phone sleeps otherwise); asked again when it comes back.
    const timer = setInterval(() => appIsActive() && void reload(), REFRESH_EVERY)
    const stopWatching = onAppActive(() => void reload())
    return () => {
      clearInterval(timer)
      stopWatching()
    }
  }, [signed, reload])

  useEffect(() => {
    if (isLanguage(signed?.user.language)) languageStore.set(signed.user.language)
  }, [signed])

  const handler = useMemo(() => (config && signed ? liveHandler(config, signed.token, signedOut) : null), [config, signed, signedOut])

  const licence = useMemo<LicenceValue>(() => {
    const entry = signed?.licence.entry ?? null
    return {
      ready: true,
      phoneCode: '',
      memory: { ...emptyLicenceMemory, entry },
      state: signed?.licence.state ?? { stopped: null, warnings: [], checkInBy: null },
      entry,
      checking,
      lastError,
      checkNow: async () => {
        await reload()
        return true
      },
      reload,
    }
  }, [signed, checking, lastError, reload])

  const session = useMemo<ShopSessionValue>(() => {
    const context = signed?.context ?? null
    return {
      place: 'live',
      handler: handler ?? (async () => new Response(null, { status: 401 })),
      status: config === undefined ? 'starting' : !signed ? 'signedOut' : 'signedIn',
      business: context ? businessOf(context) : null,
      user: signed?.user ?? null,
      context,
      signIn: async (userName, password) => {
        if (!config) return
        const answer = await askMain(config, { type: 'signIn', userName, password })
        setSigned({ token: answer.token!, user: answer.user as SignedInUser, context: answer.context as MeContext, licence: answer.licence! })
      },
      signOut: async () => {
        if (config && signed) await askMain(config, { type: 'signOut', token: signed.token }).catch(() => undefined)
        setSigned(null)
      },
      changePassword: async (current, next) => {
        if (config && signed) await askMain(config, { type: 'changePassword', token: signed.token, current, next })
      },
      reload,
      can: ({ feature, permission }) => !!context && (!feature || context.enabledFeatures.includes(feature)) && (!permission || context.permissions.includes(permission)),
      chooseLanguage: async (language) => {
        if (!isLanguage(language)) return
        await chooseLanguage(language, false)
        if (config && signed) {
          await askMain(config, { type: 'language', token: signed.token, language }).catch(() => undefined)
          setSigned({ ...signed, user: { ...signed.user, language } })
        }
      },
    }
  }, [config, signed, handler, reload])

  return (
    <LicenceContext.Provider value={licence}>
      <ShopSessionContext.Provider value={session}>{children}</ShopSessionContext.Provider>
    </LicenceContext.Provider>
  )
}

function LiveGate() {
  const session = useShopSession()
  if (session.status === 'starting') return <Loading kind="spinner" />
  if (session.status === 'signedIn' && session.context) {
    if (session.user?.mustChangePassword) return <ForcedPasswordScreen />
    return <ShopWorkspace key={session.user?.id} />
  }
  return <LiveSignInScreen />
}

function LiveSignInScreen() {
  const t = useT()
  const session = useShopSession()
  const { setMode } = useAppMode()
  const [config, setConfig] = useState<LiveConfig | null>(null)
  const [userName, setUserName] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [scanning, setScanning] = useState(false)
  const [scanned, setScanned] = useState(false)

  useEffect(() => {
    void liveConfig().then(setConfig)
  }, [scanning])

  if (scanning) {
    return (
      <QrScanner
        help={t('Point the camera at the QR code on the owner’s Phones page')}
        onCancel={() => setScanning(false)}
        onScan={async (text) => {
          const address = addressFromQr(text)
          if (config) await saveLiveConfig({ ...config, address })
          setScanned(true)
          setScanning(false)
        }}
      />
    )
  }

  return (
    <Page title={config?.shopName ?? t('Shop')} subtitle={t('Staff phone, live over Wi-Fi')}>
      <Card>
        <Title>{t('Sign in')}</Title>
        <Field label={t('User name')} value={userName} onChangeText={setUserName} autoCapitalize="none" autoCorrect={false} />
        <Field label={t('Password')} value={password} onChangeText={setPassword} secureTextEntry />
        <ErrorBox message={error} />
        <Button
          label={t('Sign in')}
          busy={busy}
          onPress={async () => {
            setBusy(true)
            setError(null)
            try {
              await session.signIn(userName, password)
            } catch (e) {
              setError(e instanceof Error ? t(e.message) : String(e))
              setBusy(false)
            }
          }}
        />
        <Muted>{t('The owner’s phone checks your password. It must be on, with the shop app open, on the same Wi-Fi.')}</Muted>
      </Card>
      {scanned ? <Notice tone="success" message={t('Found the owner’s phone. Sign in again.')} /> : null}
      <TextLink label={t('Can’t reach the owner’s phone? Scan it again')} onPress={() => setScanning(true)} />
      <SwitchCard />
      <TextLink
        label={t('Leave this shop')}
        onPress={() =>
          Alert.alert(t('Leave this shop?'), t('This phone stops working with the shop. The owner can add it again.'), [
            { text: t('Cancel'), style: 'cancel' },
            {
              text: t('Leave'),
              style: 'destructive',
              onPress: async () => {
                await forgetLiveConfig()
                await setMode('start')
              },
            },
          ])
        }
      />
    </Page>
  )
}
