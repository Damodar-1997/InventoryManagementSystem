import { useEffect, useState } from 'react'
import { KeyboardAvoidingView, Platform, Pressable, Text, View } from 'react-native'
import { useAuth } from '../authContext'
import { apiBaseUrl } from '../config'
import { codeOf, messageOf } from '../errors'
import { colors, font, sheet, space } from '../theme'
import { AppLogo } from '../AppLogo'
import { useT } from '../i18n'
import { LanguageChooser } from '../LanguageChooser'
import { SwitchCard } from '../phoneOnly/appSwitch'
import { useOptionalAppMode } from '../phoneOnly/modeContext'
import { requestPasswordCode, resetPasswordWithCode } from '../session'
import { Button, Card, ErrorBox, Field, Muted, Notice, Screen, Title } from '../ui'

export function SignInScreen() {
  const t = useT()
  const { state, signIn } = useAuth()
  const [userName, setUserName] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [needsCode, setNeedsCode] = useState(false)
  // Lost phone: a one-time backup code instead of the authenticator code.
  const [useBackup, setUseBackup] = useState(false)
  const [backupCode, setBackupCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [forgot, setForgot] = useState(false)
  const [passwordReset, setPasswordReset] = useState(false)
  const reason = state.status === 'signedOut' ? state.reason : null
  const appMode = useOptionalAppMode()

  async function submit() {
    if (!userName.trim() || !password) {
      setError(t('Type your user name and password.'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      await signIn(userName.trim(), password, needsCode && !useBackup ? code : undefined, needsCode && useBackup ? backupCode.trim() : undefined)
    } catch (e) {
      if (codeOf(e) === 'two_factor_required') {
        setNeedsCode(true)
        setError(null)
      } else {
        setError(messageOf(e))
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen>
        <View style={styles.header}>
          <AppLogo />
          <Text style={styles.brand}>{t('Smart Inventory Management System')}</Text>
          <Muted>{t('Sign in to your business')}</Muted>
        </View>
        <LanguageChooser signedIn={false} />
        {reason && !forgot ? <Notice tone="warning" message={reason.message} /> : null}
        {passwordReset && !forgot ? <Notice tone="success" message={t('Your password is changed. Sign in with your new password.')} /> : null}
        {forgot ? (
          <ForgotPassword
            initialLogin={userName.trim()}
            onCancel={() => setForgot(false)}
            onDone={(login) => {
              setUserName(login)
              setPassword('')
              setPasswordReset(true)
              setForgot(false)
            }}
          />
        ) : (
          <Card>
            <Field label={t('User name or email')} value={userName} onChangeText={setUserName} autoCapitalize="none" autoCorrect={false} autoComplete="username" textContentType="username" />
            <Field label={t('Password')} value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" textContentType="password" onSubmitEditing={() => void submit()} />
            {needsCode && useBackup ? (
              <Field
                label={t('Backup code')}
                value={backupCode}
                onChangeText={setBackupCode}
                autoCapitalize="characters"
                autoCorrect={false}
                maxLength={20}
                hint={t('One of the codes you saved, like ABCDE-23456. Each code works only once.')}
              />
            ) : null}
            {needsCode && !useBackup ? (
              <Field
                label={t('Code from your authenticator app')}
                value={code}
                onChangeText={setCode}
                keyboardType="number-pad"
                maxLength={7}
                autoComplete="one-time-code"
                textContentType="oneTimeCode"
                hint={t('Open the authenticator app on your phone and type the 6-digit code.')}
              />
            ) : null}
            {needsCode ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setError(null)
                  setUseBackup((value) => !value)
                }}
                style={styles.forgot}
                hitSlop={8}
              >
                <Text style={styles.link}>{useBackup ? t('Use the authenticator code instead') : t('Lost your phone? Use a backup code')}</Text>
              </Pressable>
            ) : null}
            <ErrorBox message={error} />
            <Button label={t('Sign in')} onPress={() => void submit()} busy={busy} />
            <Pressable accessibilityRole="button" onPress={() => { setError(null); setForgot(true) }} style={styles.forgot} hitSlop={8}>
              <Text style={styles.link}>{t('Forgot password?')}</Text>
            </Pressable>
          </Card>
        )}
        {appMode && !forgot ? (
          <Pressable accessibilityRole="button" onPress={() => void appMode.setMode('start')} style={styles.forgot} hitSlop={8}>
            <Text style={styles.link}>{t('No server? Use on this phone only')}</Text>
          </Pressable>
        ) : null}
        {!forgot ? <SwitchCard /> : null}
        <Text style={styles.server}>{t('Server: {url}', { url: apiBaseUrl })}</Text>
      </Screen>
    </KeyboardAvoidingView>
  )
}

const resendSeconds = 60

/**
 * Forgot password, in two steps: the user name or e-mail, then the 6-digit code from the e-mail and a new password.
 * The server answers the first step the same way for every name, so the screen never says whether an account exists.
 */
function ForgotPassword({ initialLogin, onDone, onCancel }: { initialLogin: string; onDone: (login: string) => void; onCancel: () => void }) {
  const [login, setLogin] = useState(initialLogin)
  const [step, setStep] = useState<'ask' | 'code'>('ask')
  const [code, setCode] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [wait, setWait] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (wait <= 0) return
    const timer = setTimeout(() => setWait((s) => s - 1), 1000)
    return () => clearTimeout(timer)
  }, [wait])

  async function ask() {
    if (!login.trim()) return setError('Type your user name or e-mail.')
    setBusy(true)
    setError(null)
    try {
      await requestPasswordCode(login.trim())
      setStep('code')
      setWait(resendSeconds)
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  async function save() {
    const digits = code.replace(/\D/g, '')
    if (digits.length !== 6) return setError('Type the 6-digit code from the e-mail.')
    if (next.length < 10) return setError('The new password needs at least 10 characters.')
    if (next !== confirm) return setError('The two new passwords are not the same.')
    setBusy(true)
    setError(null)
    try {
      await resetPasswordWithCode({ login: login.trim(), code: digits, newPassword: next })
      onDone(login.trim())
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  if (step === 'ask')
    return (
      <Card>
        <Title>Forgot password</Title>
        <Muted>Type your user name or e-mail. We will send a code to choose a new password.</Muted>
        <Field label="User name or email" value={login} onChangeText={setLogin} autoCapitalize="none" autoCorrect={false} autoComplete="username" autoFocus onSubmitEditing={() => void ask()} />
        <ErrorBox message={error} />
        <Button label="Send code" onPress={() => void ask()} busy={busy} />
        <Button label="Back to sign in" variant="outline" onPress={onCancel} />
      </Card>
    )

  return (
    <Card>
      <Title>Choose a new password</Title>
      <Notice
        message={`If ${login.trim()} has an e-mail address, we sent it a 6-digit code. It works for 15 minutes. Look in the spam folder too. No e-mail? Your Owner was told that you need a new password; ask them.`}
      />
      <Field label="Code from the e-mail" value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={7} autoComplete="one-time-code" textContentType="oneTimeCode" />
      <Field label="New password" value={next} onChangeText={setNext} secureTextEntry autoComplete="new-password" textContentType="newPassword" hint="At least 10 characters, with a small letter and a number." />
      <Field label="Confirm new password" value={confirm} onChangeText={setConfirm} secureTextEntry autoComplete="new-password" textContentType="newPassword" />
      <ErrorBox message={error} />
      <Button label="Save new password" onPress={() => void save()} busy={busy} />
      <Button label={wait > 0 ? `Send the code again in ${wait} s` : 'Send the code again'} variant="outline" disabled={wait > 0 || busy} onPress={() => void ask()} />
      <Button label="Back to sign in" variant="outline" onPress={onCancel} />
    </Card>
  )
}

export function ChangePasswordScreen() {
  const { changePassword, signOut } = useAuth()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    if (next.length < 10) return setError('The new password needs at least 10 characters.')
    if (next !== confirm) return setError('The two new passwords are not the same.')
    setBusy(true)
    setError(null)
    try {
      await changePassword(current, next)
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen>
      <View style={styles.header}>
        <Text style={styles.brand}>Choose a new password</Text>
        <Muted>Your password is temporary. Choose your own password to continue.</Muted>
      </View>
      <Card>
        <Field label="Temporary password" value={current} onChangeText={setCurrent} secureTextEntry />
        <Field label="New password" value={next} onChangeText={setNext} secureTextEntry hint="At least 10 characters, with a small letter and a number." />
        <Field label="Confirm new password" value={confirm} onChangeText={setConfirm} secureTextEntry />
        <ErrorBox message={error} />
        <Button label="Save and continue" onPress={() => void submit()} busy={busy} />
        <Button label="Cancel" variant="outline" onPress={() => void signOut()} />
      </Card>
    </Screen>
  )
}

const styles = sheet({
  flex: { flex: 1 },
  header: { marginTop: space.xl * 2, marginBottom: space.md, gap: space.xs },
  brand: { fontSize: font.big, fontWeight: '700', color: colors.primary },
  server: { fontSize: 11, color: colors.muted, textAlign: 'center', marginTop: space.lg },
  forgot: { alignSelf: 'center', paddingVertical: space.sm },
  link: { color: colors.primary, fontWeight: '700', fontSize: font.body },
})
