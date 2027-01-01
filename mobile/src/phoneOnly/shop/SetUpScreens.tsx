import { gstStates } from '@ims/shared'
import { useEffect, useState } from 'react'
import { useLanguage, useT } from '../../i18n'
import { Button, Card, Chips, ErrorBox, Field, Muted, Notice, Segmented, Title } from '../../ui'
import { SwitchCard } from '../appSwitch'
import { TestOnlyShopCard } from '../testOnly'
import { CodeBox, Page, TextLink } from '../widgets'
import { formatRecoveryCode, MIN_PASSWORD, ownerUserName, passwordProblem, resetOwnerWithHostCode, resetOwnerWithRecoveryCode, setUpShop, type SetUpInput } from './identity'
import { useLicence } from './licenceContext'
import { DriveRestoreCard } from './DriveCards'
import { emailCodesReady, ownerEmail, resetOwnerWithEmailCode, resetPersonWithEmailCode, sendPersonResetCode, sendResetCode } from './emailCode'
import { ImportPackageCard } from './PackageScreens'
import { RestoreCard } from './ReportsBackupScreens'
import { useShopSession } from './sessionContext'

type Scheme = SetUpInput['business']['gstScheme']

/** Popular states first; the rest follow in the list's order. */
const firstStates = ['36', '37', '29', '33', '27', '32']
const stateOptions = [...firstStates.map((c) => gstStates.find((s) => s.code === c)!), ...gstStates.filter((s) => !firstStates.includes(s.code))]

/**
 * The shop's first set-up on this phone (design 10 §4.2): the business, then the Owner's account, then the recovery
 * code to write down.
 */
export function ShopSetUpScreen() {
  const t = useT()
  const session = useShopSession()
  const licence = useLicence()
  const [step, setStep] = useState<'business' | 'owner' | 'recovery'>('business')
  const [displayName, setDisplayName] = useState(licence.entry?.shopName ?? '')
  const [legalName, setLegalName] = useState('')
  const [scheme, setScheme] = useState<Scheme>('unregistered')
  const [gstin, setGstin] = useState('')
  const [stateCode, setStateCode] = useState('36')
  const [address, setAddress] = useState('')
  const [city, setCity] = useState('')
  const [postalCode, setPostalCode] = useState('')
  const [phone, setPhone] = useState('')
  const [fullName, setFullName] = useState('')
  const [userName, setUserName] = useState('')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [recovery, setRecovery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showAllStates, setShowAllStates] = useState(false)

  const cleanGstin = gstin.trim().toUpperCase()

  function nextFromBusiness() {
    if (!displayName.trim()) return setError(t('Type the shop name.'))
    if (scheme !== 'unregistered' && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(cleanGstin)) return setError(t('Type the 15-character GSTIN, like 36ABCDE1234F1Z5.'))
    setError(null)
    setStep('owner')
  }

  async function finish() {
    if (!fullName.trim() || !userName.trim()) return setError(t('Type your name and a user name.'))
    const problem = passwordProblem(password)
    if (problem) return setError(t('Use at least {n} characters.', { n: MIN_PASSWORD }))
    if (password !== again) return setError(t('The two passwords are not the same.'))
    setBusy(true)
    setError(null)
    try {
      const code = await setUpShop({
        business: {
          displayName: displayName.trim(),
          legalName: legalName.trim() || displayName.trim(),
          gstScheme: scheme,
          gstin: scheme === 'unregistered' ? null : cleanGstin,
          stateCode: scheme === 'unregistered' ? stateCode : cleanGstin.slice(0, 2),
          addressLine1: address.trim() || null,
          city: city.trim() || null,
          postalCode: postalCode.trim() || null,
          phone: phone.trim() || null,
        },
        owner: { fullName: fullName.trim(), userName: userName.trim(), password },
      })
      setRecovery(code)
      setStep('recovery')
    } catch (e) {
      setError(e instanceof Error ? t(e.message) : String(e))
    } finally {
      setBusy(false)
    }
  }

  if (step === 'recovery') {
    return (
      <Page title={t('Write down your recovery code')} subtitle={t('Step 3 of 3')}>
        <Card>
          <CodeBox label={t('Recovery code')} code={formatRecoveryCode(recovery)} />
          <Notice tone="warning" message={t('If you forget your password, this code lets you choose a new one, even without internet. Write it on paper and keep it safe. It is shown only now.')} />
          <Button
            label={t('I have written it down')}
            busy={busy}
            onPress={async () => {
              setBusy(true)
              // Signed in first, so the sign-in screen is never shown in between.
              await session.signIn(userName.trim(), password)
              await session.reload()
            }}
          />
        </Card>
      </Page>
    )
  }

  if (step === 'owner') {
    return (
      <Page title={t('Your account')} subtitle={t('Step 2 of 3: you are the shop owner. You can add staff later.')}>
        <Card>
          <Field label={t('Your name')} value={fullName} onChangeText={setFullName} autoComplete="name" />
          <Field label={t('User name')} value={userName} onChangeText={setUserName} autoCapitalize="none" autoCorrect={false} hint={t('For signing in, like ravi or ravi.kumar')} />
          <Field label={t('Password')} value={password} onChangeText={setPassword} secureTextEntry hint={t('At least {n} characters.', { n: MIN_PASSWORD })} />
          <Field label={t('Password again')} value={again} onChangeText={setAgain} secureTextEntry />
          <ErrorBox message={error} />
          <Button label={t('Finish')} busy={busy} onPress={() => void finish()} />
          <TextLink label={t('Back')} onPress={() => setStep('business')} />
        </Card>
      </Page>
    )
  }

  return (
    <Page title={t('Your shop')} subtitle={t('Step 1 of 3: these details are printed on your bills.')}>
      <Card>
        <Field label={t('Shop name')} value={displayName} onChangeText={setDisplayName} />
        <Field label={t('Legal name (optional)')} value={legalName} onChangeText={setLegalName} hint={t('The name on your GST registration, if different.')} />
        <Title>{t('GST')}</Title>
        <Segmented<Scheme>
          options={[
            { value: 'unregistered', label: t('Not registered') },
            { value: 'regular', label: t('Regular') },
            { value: 'composition', label: t('Composition') },
          ]}
          value={scheme}
          onChange={setScheme}
        />
        {scheme === 'unregistered' ? (
          <>
            <Chips label={t('State')} options={(showAllStates ? stateOptions : stateOptions.slice(0, 6)).map((s) => ({ value: s.code, label: s.name }))} value={stateCode} onChange={setStateCode} />
            {!showAllStates ? <TextLink label={t('Show all states')} onPress={() => setShowAllStates(true)} /> : null}
          </>
        ) : (
          <Field label={t('GSTIN')} value={gstin} onChangeText={setGstin} autoCapitalize="characters" autoCorrect={false} maxLength={15} />
        )}
        <Field label={t('Address (optional)')} value={address} onChangeText={setAddress} />
        <Field label={t('City (optional)')} value={city} onChangeText={setCity} />
        <Field label={t('PIN code (optional)')} value={postalCode} onChangeText={setPostalCode} keyboardType="number-pad" maxLength={6} />
        <Field label={t('Shop phone (optional)')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
        <ErrorBox message={error} />
        <Button label={t('Next')} onPress={nextFromBusiness} />
      </Card>
      {/* A new phone for a shop that already has a backup: bring everything back instead of starting again. */}
      <Muted>{t('Moving your shop to this phone? Restore it from Google Drive, import its package, or restore its backup file, instead.')}</Muted>
      <DriveRestoreCard allowed={!licence.state.stopped} onRestored={session.reload} />
      <ImportPackageCard allowed={!licence.state.stopped} onImported={session.reload} />
      <RestoreCard allowed={!licence.state.stopped} onRestored={session.reload} />
      <SwitchCard />
      <TestOnlyShopCard />
    </Page>
  )
}

/** Sign-in on the shop phone, with the two ways back in for a forgotten Owner password (design 10 §4.6). */
export function ShopSignInScreen() {
  const t = useT()
  const session = useShopSession()
  const [userName, setUserName] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [forgot, setForgot] = useState(false)
  const [done, setDone] = useState<string | null>(null)
  const [forgotMine, setForgotMine] = useState(false)

  if (forgotMine) {
    return (
      <ForgotMyPassword
        initialUserName={userName}
        onCancel={() => setForgotMine(false)}
        onDone={(message, name) => {
          setDone(message)
          setUserName(name)
          setPassword('')
          setForgotMine(false)
        }}
      />
    )
  }

  if (forgot) {
    return (
      <ForgotOwnerPassword
        onCancel={() => setForgot(false)}
        onDone={(message, owner) => {
          setDone(message)
          if (owner) setUserName(owner)
          setPassword('')
          setForgot(false)
        }}
      />
    )
  }

  return (
    <Page title={session.business?.displayName ?? t('Smart Inventory')} subtitle={t('Sign in on this phone')}>
      {done ? <Notice tone="success" message={done} /> : null}
      <Card>
        <Field label={t('User name')} value={userName} onChangeText={setUserName} autoCapitalize="none" autoCorrect={false} autoComplete="username" />
        <Field label={t('Password')} value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" />
        <ErrorBox message={error} />
        <Button
          label={t('Sign in')}
          busy={busy}
          onPress={async () => {
            if (!userName.trim() || !password) return setError(t('Type your user name and password.'))
            setBusy(true)
            setError(null)
            try {
              await session.signIn(userName, password)
            } catch (e) {
              setError(e instanceof Error ? t(e.message) : String(e))
            } finally {
              setBusy(false)
            }
          }}
        />
        <TextLink label={t('Forgot password?')} onPress={() => setForgot(true)} />
        {emailCodesReady() ? (
          <TextLink label={t('Staff: forgot your password? Get a code by e-mail')} onPress={() => setForgotMine(true)} />
        ) : (
          <Muted>{t('Staff: ask the shop owner to set a new password for you.')}</Muted>
        )}
      </Card>
      <SwitchCard />
      <TestOnlyShopCard />
    </Page>
  )
}

/** Forgot password for anyone whose owner saved their e-mail (ADR 0030): a code to their own address. */
function ForgotMyPassword({ initialUserName, onCancel, onDone }: { initialUserName: string; onCancel: () => void; onDone: (message: string, userName: string) => void }) {
  const t = useT()
  const language = useLanguage()
  const [userName, setUserName] = useState(initialUserName)
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function run(work: () => Promise<void>) {
    setBusy(true)
    setError(null)
    try {
      await work()
    } catch (e) {
      setError(e instanceof Error ? t(e.message) : String(e))
    } finally {
      setBusy(false)
    }
  }

  const sendCode = () =>
    run(async () => {
      setSentTo(await sendPersonResetCode(userName, language))
      setCode('')
    })

  const submit = () =>
    run(async () => {
      if (passwordProblem(password)) throw new Error(t('Use at least {n} characters.', { n: MIN_PASSWORD }))
      if (password !== again) throw new Error(t('The two passwords are not the same.'))
      await resetPersonWithEmailCode(userName, code, password)
      onDone(t('Your password is changed. Sign in with your new password.'), userName.trim())
    })

  return (
    <Page title={t('Forgot your password')} subtitle={t('A 6-digit code comes to your e-mail. It works once, for 10 minutes. Internet is needed.')}>
      <Card>
        <Field label={t('User name')} value={userName} onChangeText={setUserName} autoCapitalize="none" autoCorrect={false} editable={!sentTo} />
        {sentTo ? (
          <>
            <Notice message={t('We sent a code to {email}. Check your Spam folder too.', { email: sentTo })} />
            <Field label={t('Code from the e-mail')} value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} />
            <Field label={t('New password')} value={password} onChangeText={setPassword} secureTextEntry hint={t('At least {n} characters.', { n: MIN_PASSWORD })} />
            <Field label={t('New password again')} value={again} onChangeText={setAgain} secureTextEntry />
            <ErrorBox message={error} />
            <Button label={t('Set new password')} busy={busy} onPress={() => void submit()} />
            <Button label={t('Send code again')} variant="outline" disabled={busy} onPress={() => void sendCode()} />
          </>
        ) : (
          <>
            <ErrorBox message={error} />
            <Button label={t('Send code')} busy={busy} disabled={!userName.trim()} onPress={() => void sendCode()} />
          </>
        )}
        <Muted>{t('No e-mail saved? Ask the shop owner to set a new password for you.')}</Muted>
        <TextLink label={t('Back to sign in')} onPress={onCancel} />
      </Card>
    </Page>
  )
}

function ForgotOwnerPassword({ onCancel, onDone }: { onCancel: () => void; onDone: (message: string, owner: string | null) => void }) {
  const t = useT()
  const language = useLanguage()
  const [way, setWay] = useState<'email' | 'recovery' | 'host'>('recovery')
  // The e-mail way shows only when this app can send codes and the Owner saved an e-mail (ADR 0028).
  const [emailReady, setEmailReady] = useState(false)
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [newRecovery, setNewRecovery] = useState<string | null>(null)
  const [owner, setOwner] = useState<string | null>(null)

  useEffect(() => {
    if (!emailCodesReady()) return
    void ownerEmail().then((saved) => {
      if (!saved) return
      setEmailReady(true)
      setWay('email')
    })
  }, [])

  async function sendCode() {
    setBusy(true)
    setError(null)
    try {
      setSentTo(await sendResetCode(language))
      setCode('')
    } catch (e) {
      setError(e instanceof Error ? t(e.message) : String(e))
    } finally {
      setBusy(false)
    }
  }

  if (newRecovery) {
    return (
      <Page title={t('Your new recovery code')}>
        <Card>
          <Notice tone="success" message={t('Your password is changed.')} />
          <CodeBox label={t('Recovery code')} code={formatRecoveryCode(newRecovery)} />
          <Notice tone="warning" message={t('The old recovery code no longer works. Write this new one down and keep it safe.')} />
          <Button label={t('I have written it down')} onPress={() => onDone(t('Sign in with your new password.'), owner)} />
        </Card>
      </Page>
    )
  }

  async function submit() {
    if (passwordProblem(password)) return setError(t('Use at least {n} characters.', { n: MIN_PASSWORD }))
    if (password !== again) return setError(t('The two passwords are not the same.'))
    setBusy(true)
    setError(null)
    try {
      const name = await ownerUserName()
      setOwner(name)
      if (way === 'recovery') {
        setNewRecovery(await resetOwnerWithRecoveryCode(code, password))
      } else if (way === 'email') {
        await resetOwnerWithEmailCode(code, password)
        onDone(t('Your password is changed. Sign in with your new password.'), name)
      } else {
        await resetOwnerWithHostCode(code, password)
        onDone(t('Your password is changed. Sign in with your new password.'), name)
      }
    } catch (e) {
      setError(e instanceof Error ? t(e.message) : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Page title={t('Forgot the owner’s password')} subtitle={t('For the shop owner only.')}>
      <Card>
        <Segmented<'email' | 'recovery' | 'host'>
          options={[
            ...(emailReady ? [{ value: 'email' as const, label: t('E-mail code') }] : []),
            { value: 'recovery', label: t('Recovery code') },
            { value: 'host', label: t('Code from app owner') },
          ]}
          value={way}
          onChange={(value) => {
            setWay(value)
            setCode('')
            setError(null)
          }}
        />
        <Muted>
          {way === 'email'
            ? t('A 6-digit code comes to the owner’s e-mail. It works once, for 10 minutes. Internet is needed.')
            : way === 'recovery'
              ? t('The code you wrote down when the shop was set up. Works without internet.')
              : t('Ask the app owner for a reset code. It works once, for 3 days, and needs internet.')}
        </Muted>
        {way === 'email' ? (
          sentTo ? (
            <>
              <Notice message={t('We sent a code to {email}. Check your Spam folder too.', { email: sentTo })} />
              <Field label={t('Code from the e-mail')} value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} />
            </>
          ) : (
            <>
              <ErrorBox message={error} />
              <Button label={t('Send code')} busy={busy} onPress={() => void sendCode()} />
            </>
          )
        ) : (
          <Field label={way === 'recovery' ? t('Recovery code') : t('Reset code')} value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} />
        )}
        {way === 'email' && !sentTo ? (
          <TextLink label={t('Back to sign in')} onPress={onCancel} />
        ) : (
          <>
            <Field label={t('New password')} value={password} onChangeText={setPassword} secureTextEntry hint={t('At least {n} characters.', { n: MIN_PASSWORD })} />
            <Field label={t('New password again')} value={again} onChangeText={setAgain} secureTextEntry />
            <ErrorBox message={error} />
            <Button label={t('Set new password')} busy={busy} onPress={() => void submit()} />
            {way === 'email' ? <Button label={t('Send code again')} variant="outline" disabled={busy} onPress={() => void sendCode()} /> : null}
            <TextLink label={t('Back to sign in')} onPress={onCancel} />
          </>
        )}
      </Card>
    </Page>
  )
}
