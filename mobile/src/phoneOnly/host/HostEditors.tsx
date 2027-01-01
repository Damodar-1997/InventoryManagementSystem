import { businessTypeOf, businessTypes, formatDateTime, withFeature, withoutFeature, type BusinessType } from '@ims/shared'
import { groupCode, phoneFeatures, shopFeatures } from '@ims/shared/licence'
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native'
import { useEffect, useMemo, useState } from 'react'
import { Alert, Switch } from 'react-native'
import { useT } from '../../i18n'
import { Button, Card, Chips, DateField, ErrorBox, Field, ListItem, Loading, Muted, Notice, Row, Screen, Segmented, Title } from '../../ui'
import { shareText } from '../platform'
import { UseThisPhonesCode } from '../ownerSwitch'
import { CodeBox } from '../widgets'
import type { HostNavigation, HostStackParams } from './HostApp'
import {
  appNotice,
  backUpToGithubNow,
  DEFAULT_CHECK_IN_DAYS,
  defaultCheckInDays,
  getShop,
  githubBackupState,
  listPlans,
  makeHostBackup,
  MIN_BACKUP_PASSWORD,
  newOwnerResetCode,
  publishQuietly,
  publishState,
  removeShop,
  saveAppNotice,
  savePlan,
  saveShop,
  turnOffGithubBackup,
  turnOnGithubBackup,
  type GithubBackupState,
  type HostPlan,
  type HostShop,
} from './store'

type Published = 'yes' | 'no' | null

function PublishedNote({ published }: { published: Published }) {
  const t = useT()
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (published === 'no') void publishState().then((s) => setError(s.lastError))
  }, [published])
  if (published === 'yes') return <Notice tone="success" message={t('Published. The shop’s phone gets it at its next check-in.')} />
  if (published === 'no') return <Notice tone="warning" message={t('Saved, but not published yet: {error} Tap Publish now on the Shops list.', { error: t(error ?? '') })} />
  return null
}

/** Feature switches on top of a plan, with the same dependency rules as the web Plans page. */
function FeatureSwitches({ selected, onChange }: { selected: readonly string[]; onChange: (next: string[]) => void }) {
  const set = new Set(selected)
  return (
    <>
      {phoneFeatures.map((f) => (
        <ListItem
          key={f.code}
          title={f.name}
          subtitle={f.description}
          subtitleLines={2}
          right={
            <Switch
              value={set.has(f.code)}
              disabled={f.isCore}
              onValueChange={(on) => onChange([...(on ? withFeature(phoneFeatures, set, f.code) : withoutFeature(phoneFeatures, set, f.code))])}
            />
          }
        />
      ))}
    </>
  )
}

const activationMessage = (shop: HostShop, t: ReturnType<typeof useT>) =>
  t('Smart Inventory activation code for {shop}: {code}. Open the app, tap "Use on this phone only" and type this code.', { shop: shop.name, code: groupCode(shop.activationCode, 5) })

export function ShopScreen() {
  const t = useT()
  const navigation = useNavigation<HostNavigation>()
  const { params } = useRoute<RouteProp<HostStackParams, 'Shop'>>()
  const [shop, setShop] = useState<HostShop | null>(null)
  const [plans, setPlans] = useState<HostPlan[] | null>(null)
  const [name, setName] = useState('')
  const [contact, setContact] = useState('')
  const [phoneCode, setPhoneCode] = useState('')
  const [planCode, setPlanCode] = useState('')
  const [checkInDays, setCheckInDays] = useState(String(DEFAULT_CHECK_IN_DAYS))
  const [phonesAllowed, setPhonesAllowed] = useState('1')
  const [businessType, setBusinessType] = useState<BusinessType>('general')
  const [activeUntil, setActiveUntil] = useState('')
  const [status, setStatus] = useState<'active' | 'inactive'>('active')
  const [message, setMessage] = useState('')
  const [features, setFeatures] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [published, setPublished] = useState<Published>(null)
  const [resetCode, setResetCode] = useState<string | null>(null)

  useEffect(() => {
    void (async () => {
      const list = await listPlans()
      setPlans(list)
      const existing = params.id ? await getShop(params.id) : null
      if (existing) {
        setShop(existing)
        setName(existing.name)
        setContact(existing.contact ?? '')
        setPhoneCode(existing.phoneCode)
        setPlanCode(existing.planCode)
        setCheckInDays(String(existing.checkInDays))
        setPhonesAllowed(String(existing.phonesAllowed))
        setBusinessType(existing.businessType)
        setActiveUntil(existing.activeUntil ?? '')
        setStatus(existing.status)
        setMessage(existing.message ?? '')
        setFeatures(shopFeatures(list.find((p) => p.code === existing.planCode)?.features ?? [], existing.featuresOn, existing.featuresOff))
      } else {
        const plan = list.find((p) => p.isDefault) ?? list[0]
        setPlanCode(plan?.code ?? '')
        setFeatures(plan ? shopFeatures(plan.features, [], []) : [])
        setCheckInDays(String(await defaultCheckInDays()))
      }
    })()
  }, [params.id])

  const plan = useMemo(() => plans?.find((p) => p.code === planCode), [plans, planCode])
  if (!plans || !features) return <Loading />

  async function save(nextStatus = status) {
    setBusy(true)
    setError(null)
    setPublished(null)
    try {
      const planFeatures = plan?.features ?? []
      const chosen = new Set(features)
      const saved = await saveShop(shop?.id ?? null, {
        name,
        contact: contact || null,
        phoneCode,
        status: nextStatus,
        checkInDays: Number(checkInDays),
        activeUntil: activeUntil.trim() || null,
        planCode,
        featuresOn: features!.filter((f) => !planFeatures.includes(f)),
        featuresOff: planFeatures.filter((f) => !chosen.has(f)),
        message: message || null,
        phonesAllowed: Number(phonesAllowed),
        businessType,
      })
      setShop(saved)
      setStatus(saved.status)
      setPublished((await publishQuietly()) ? 'yes' : 'no')
      if (!shop) navigation.setParams({ id: saved.id })
    } catch (e) {
      setError(e instanceof Error ? t(e.message) : String(e))
    } finally {
      setBusy(false)
    }
  }


  const statusOptions = [
    { value: 'active' as const, label: t('Active') },
    { value: 'inactive' as const, label: t('Switched off') },
  ]

  return (
    <Screen>
      {shop ? (
        <Card>
          <CodeBox label={t('Activation code')} code={groupCode(shop.activationCode, 5)} shareMessage={activationMessage(shop, t)} />
          <Muted>{t('Tap Share and send it to the shop. They type it in the app under "Use on this phone only". Treat it like a password: it opens this shop’s licence.')}</Muted>
        </Card>
      ) : null}
      <Card>
        <Title>{t('Shop')}</Title>
        <Field label={t('Shop name')} value={name} onChangeText={setName} />
        <Chips label={t('Business type')} options={businessTypes.map((b) => ({ value: b.code, label: b.name }))} value={businessType} onChange={(value) => setBusinessType(businessTypeOf(value))} />
        <Muted>
          {businessTypes.find((b) => b.code === businessType)?.detail}.{' '}
          {t('It changes some words on the shop’s screens, and a new shop starts with fitting units and categories. No data changes.')}
        </Muted>
        <Field label={t('Contact phone (optional)')} value={contact} onChangeText={setContact} keyboardType="phone-pad" />
        <Field
          label={t('Phone code (optional)')}
          value={phoneCode}
          onChangeText={setPhoneCode}
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={80}
          hint={
            shop?.phoneCode
              ? t('Locked to this phone. To move the shop to a new phone, type the new phone’s code; the old phone stops at its next check-in. Empty: any phone.')
              : t('Leave it empty: the activation code works on any phone. To lock the shop to one phone, type the code the shop sees on its phone under More → Licence.')
          }
        />
        <UseThisPhonesCode onCode={setPhoneCode} />
        {shop ? <Segmented options={statusOptions} value={status} onChange={(value) => void save(value)} /> : null}
        <Field label={t('Check-in days')} value={checkInDays} onChangeText={setCheckInDays} keyboardType="number-pad" maxLength={2} hint={t('From 1 to 90. Past this many days without internet, the shop stops until it connects.')} />
        <DateField label={t('Active until (optional)')} value={activeUntil} onChange={setActiveUntil} placeholder={t('No end date')} hint={t('Last day the shop may work. Tap to pick it from the calendar. Empty for no end date.')} />
        <Field label={t('Message to the shop (optional)')} value={message} onChangeText={setMessage} multiline />
      </Card>

      <Card>
        <Title>{t('Plan and features')}</Title>
        <Chips
          label={t('Plan')}
          options={plans.map((p) => ({ value: p.code, label: p.name }))}
          value={planCode}
          onChange={(code) => {
            setPlanCode(code)
            setFeatures(shopFeatures(plans.find((p) => p.code === code)?.features ?? [], [], []))
          }}
        />
        <Muted>{t('Switching a feature off hides its screens on the shop’s phone. Its data is never deleted.')}</Muted>
        <FeatureSwitches selected={features} onChange={setFeatures} />
        <Field
          label={t('Phones allowed')}
          value={phonesAllowed}
          onChangeText={setPhonesAllowed}
          keyboardType="number-pad"
          maxLength={2}
          hint={t('The owner’s phone and the staff phones together, from 1 to 20. Staff phones need "More phones" switched on above.')}
        />
      </Card>

      <ErrorBox message={error} />
      <PublishedNote published={published} />
      <Button label={shop ? t('Save and publish') : t('Add shop')} busy={busy} onPress={() => void save()} />

      {shop ? (
        <>
          <Card>
            <Title>{t('Owner forgot the password')}</Title>
            <Muted>{t('Makes a reset code for the shop owner. It works once, for 3 days, and the shop needs internet to use it.')}</Muted>
            {resetCode ? (
              <CodeBox
                label={t('Reset code')}
                code={resetCode}
                shareMessage={t('Smart Inventory reset code for the shop owner: {code}. On the sign-in screen tap "Forgot password?", then "Code from app owner".', { code: resetCode })}
              />
            ) : null}
            <Button
              label={t('Make a reset code')}
              variant="outline"
              onPress={async () => {
                try {
                  setResetCode(await newOwnerResetCode(shop.id))
                  setPublished((await publishQuietly()) ? 'yes' : 'no')
                } catch (e) {
                  setError(e instanceof Error ? t(e.message) : String(e))
                }
              }}
            />
          </Card>
          <Button
            label={t('Remove shop')}
            variant="danger"
            onPress={() =>
              Alert.alert(t('Remove {name}?', { name: shop.name }), t('Its phone stops at its next check-in. You can add it again later with a new activation code.'), [
                { text: t('Cancel'), style: 'cancel' },
                {
                  text: t('Remove'),
                  style: 'destructive',
                  onPress: async () => {
                    await removeShop(shop.id)
                    await publishQuietly()
                    navigation.goBack()
                  },
                },
              ])
            }
          />
        </>
      ) : null}
    </Screen>
  )
}

export function PlanScreen() {
  const t = useT()
  const navigation = useNavigation<HostNavigation>()
  const { params } = useRoute<RouteProp<HostStackParams, 'Plan'>>()
  const [plan, setPlan] = useState<HostPlan | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void listPlans().then((list) => {
      const found = params.code ? list.find((p) => p.code === params.code) : null
      setPlan(found ?? { code: '', name: '', description: '', features: shopFeatures([], [], []), isDefault: false })
    })
  }, [params.code])

  if (!plan) return <Loading />
  return (
    <Screen>
      <Card>
        <Field label={t('Name')} value={plan.name} onChangeText={(name) => setPlan({ ...plan, name })} />
        <Field label={t('Description')} value={plan.description} onChangeText={(description) => setPlan({ ...plan, description })} />
        <ListItem title={t('Default plan for new shops')} right={<Switch value={plan.isDefault} onValueChange={(isDefault) => setPlan({ ...plan, isDefault })} />} />
      </Card>
      <Card>
        <Title>{t('Features')}</Title>
        <Muted>{t('Changing a plan changes every shop on it at the next publish.')}</Muted>
        <FeatureSwitches selected={plan.features} onChange={(features) => setPlan({ ...plan, features })} />
      </Card>
      <ErrorBox message={error} />
      <Button
        label={t('Save and publish')}
        busy={busy}
        onPress={async () => {
          setBusy(true)
          setError(null)
          try {
            await savePlan(plan)
            await publishQuietly()
            navigation.goBack()
          } catch (e) {
            setError(e instanceof Error ? t(e.message) : String(e))
            setBusy(false)
          }
        }}
      />
    </Screen>
  )
}

export function AppUpdateScreen() {
  const t = useT()
  const navigation = useNavigation<HostNavigation>()
  const [latest, setLatest] = useState('')
  const [minimum, setMinimum] = useState('')
  const [url, setUrl] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void appNotice().then((n) => {
      setLatest(n?.latestVersion ?? '')
      setMinimum(n?.minimumVersion ?? '')
      setUrl(n?.downloadUrl ?? '')
      setNote(n?.note ?? '')
    })
  }, [])

  const version = /^\d+(\.\d+){0,3}$/
  async function save(clear: boolean) {
    if (!clear && !version.test(latest.trim())) return setError(t('Type the new version, like 0.2.0.'))
    if (!clear && minimum.trim() && !version.test(minimum.trim())) return setError(t('Type the lowest allowed version, like 0.1.0, or leave it empty.'))
    if (!clear && url.trim() && !/^https:\/\//.test(url.trim())) return setError(t('The download link must start with https://'))
    setBusy(true)
    setError(null)
    await saveAppNotice(clear ? null : { latestVersion: latest.trim(), minimumVersion: minimum.trim() || null, downloadUrl: url.trim() || null, note: note.trim() || null })
    await publishQuietly()
    navigation.goBack()
  }

  return (
    <Screen>
      <Card>
        <Muted>{t('Shops on an older version see "A new version is ready" with a Download button.')}</Muted>
        <Field label={t('Newest version')} value={latest} onChangeText={setLatest} placeholder="0.2.0" autoCorrect={false} />
        <Field label={t('Download link')} value={url} onChangeText={setUrl} autoCapitalize="none" autoCorrect={false} placeholder="https://" />
        <Field label={t('Note (optional)')} value={note} onChangeText={setNote} multiline />
        <Field label={t('Lowest allowed version (optional)')} value={minimum} onChangeText={setMinimum} autoCorrect={false} hint={t('Shops below this version stop (view and backup only) until they update.')} />
        <ErrorBox message={error} />
        <Button label={t('Save and publish')} busy={busy} onPress={() => void save(false)} />
        <Button label={t('Remove the notice')} variant="outline" disabled={busy} onPress={() => void save(true)} />
      </Card>
    </Screen>
  )
}

/** The automatic locked copy on GitHub (ADR 0026): on or off, its password, the last copy, and "Back up now". */
function GithubBackupCard() {
  const t = useT()
  const [state, setState] = useState<GithubBackupState | null>(null)
  const [changing, setChanging] = useState(false)
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  useEffect(() => {
    void githubBackupState().then(setState)
  }, [])

  if (!state) return <Loading kind="lines" />

  async function run(work: () => Promise<void>, message: string) {
    setBusy(true)
    setError(null)
    setDone(null)
    try {
      await work()
      setDone(message)
      setChanging(false)
      setPassword('')
      setAgain('')
    } catch (e) {
      setError(e instanceof Error ? t(e.message) : String(e))
    } finally {
      setState(await githubBackupState())
      setBusy(false)
    }
  }

  const showForm = !state.on || changing
  return (
    <Card>
      <Title>{t('Automatic backup to GitHub')}</Title>
      <Muted>{t('A locked copy of everything (signing key, GitHub key, shops, plans) in your own GitHub. It is updated each time you publish. On a new phone, or after the app is removed: App owner → From GitHub, then your GitHub key and backup password.')}</Muted>
      {state.on ? (
        <Row label={t('Last copy')} value={state.lastSavedAt ? formatDateTime(state.lastSavedAt) : t('Not yet')} />
      ) : (
        <Notice tone="warning" message={t('Off. If this phone is lost or the app is removed, the shops need a new app.')} />
      )}
      {state.on && state.lastError ? <Notice tone="warning" message={t('The last copy could not be saved: {reason}', { reason: t(state.lastError) })} /> : null}
      {showForm ? (
        <>
          <Field label={t('Backup password')} value={password} onChangeText={setPassword} secureTextEntry hint={t('At least {n} characters. Write it down: nobody can open the copy without it.', { n: MIN_BACKUP_PASSWORD })} />
          <Field label={t('Backup password again')} value={again} onChangeText={setAgain} secureTextEntry />
        </>
      ) : null}
      <ErrorBox message={error} />
      {done ? <Notice tone="success" message={done} /> : null}
      {showForm ? (
        <Button
          label={state.on ? t('Save new backup password') : t('Turn on')}
          busy={busy}
          onPress={() => {
            if (password.length < MIN_BACKUP_PASSWORD) return setError(t('Use at least {n} characters.', { n: MIN_BACKUP_PASSWORD }))
            if (password !== again) return setError(t('The two passwords are not the same.'))
            void run(() => turnOnGithubBackup(password), t('Saved. A locked copy is in your GitHub.'))
          }}
        />
      ) : (
        <>
          <Button label={t('Back up now')} busy={busy} onPress={() => void run(backUpToGithubNow, t('Saved. A locked copy is in your GitHub.'))} />
          <Button label={t('Change backup password')} variant="outline" disabled={busy} onPress={() => setChanging(true)} />
        </>
      )}
      {state.on && changing ? <Button label={t('Cancel')} variant="outline" disabled={busy} onPress={() => setChanging(false)} /> : null}
      {state.on && !changing ? (
        <Button
          label={t('Turn off')}
          variant="outline"
          disabled={busy}
          onPress={() =>
            Alert.alert(t('Turn off the GitHub backup?'), t('No new copies are saved. The last copy stays in your GitHub.'), [
              { text: t('Cancel'), style: 'cancel' },
              { text: t('Turn off'), style: 'destructive', onPress: () => void run(turnOffGithubBackup, t('The GitHub backup is off.')) },
            ])
          }
        />
      ) : null}
    </Card>
  )
}

export function HostBackupScreen() {
  const t = useT()
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  return (
    <Screen>
      <GithubBackupCard />
      <Card>
        <Title>{t('Backup text')}</Title>
        <Muted>{t('The backup holds your signing key, your GitHub key, all shops with their activation codes, and the plans. Send it to yourself (WhatsApp, e-mail, Drive) and keep it safe.')}</Muted>
        <Notice tone="warning" message={t('Choose a backup password and remember it. Without it the backup cannot be opened by anyone.')} />
        <Field label={t('Backup password')} value={password} onChangeText={setPassword} secureTextEntry hint={t('At least {n} characters.', { n: 10 })} />
        <Field label={t('Backup password again')} value={again} onChangeText={setAgain} secureTextEntry />
        <ErrorBox message={error} />
        {done ? <Notice tone="success" message={t('Backup made. Keep it somewhere safe.')} /> : null}
        <Button
          label={t('Make backup and share')}
          busy={busy}
          onPress={async () => {
            if (password.length < 10) return setError(t('Use at least {n} characters.', { n: 10 }))
            if (password !== again) return setError(t('The two passwords are not the same.'))
            setBusy(true)
            setError(null)
            try {
              const text = await makeHostBackup(password)
              await shareText(text)
              setDone(true)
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
