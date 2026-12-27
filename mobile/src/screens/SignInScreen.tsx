import { useState } from 'react'
import { KeyboardAvoidingView, Platform, StyleSheet, Text, View } from 'react-native'
import { useAuth } from '../authContext'
import { apiBaseUrl } from '../config'
import { codeOf, messageOf } from '../errors'
import { colors, font, space } from '../theme'
import { Button, Card, ErrorBox, Field, Muted, Notice, Screen } from '../ui'

export function SignInScreen() {
  const { state, signIn } = useAuth()
  const [userName, setUserName] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [needsCode, setNeedsCode] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const reason = state.status === 'signedOut' ? state.reason : null

  async function submit() {
    if (!userName.trim() || !password) {
      setError('Type your user name and password.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await signIn(userName.trim(), password, needsCode ? code : undefined)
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
          <Text style={styles.brand}>Inventory</Text>
          <Muted>Sign in to your business</Muted>
        </View>
        {reason ? <Notice tone="warning" message={reason.message} /> : null}
        <Card>
          <Field label="User name or email" value={userName} onChangeText={setUserName} autoCapitalize="none" autoCorrect={false} autoComplete="username" textContentType="username" />
          <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" textContentType="password" onSubmitEditing={() => void submit()} />
          {needsCode ? (
            <Field
              label="Code from your authenticator app"
              value={code}
              onChangeText={setCode}
              keyboardType="number-pad"
              maxLength={7}
              autoComplete="one-time-code"
              textContentType="oneTimeCode"
              hint="Open the authenticator app on your phone and type the 6-digit code."
            />
          ) : null}
          <ErrorBox message={error} />
          <Button label="Sign in" onPress={() => void submit()} busy={busy} />
        </Card>
        <Muted>Forgot your password? Ask your Owner to reset it.</Muted>
        <Text style={styles.server}>Server: {apiBaseUrl}</Text>
      </Screen>
    </KeyboardAvoidingView>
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

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: { marginTop: space.xl * 2, marginBottom: space.md, gap: space.xs },
  brand: { fontSize: font.big, fontWeight: '700', color: colors.primary },
  server: { fontSize: 11, color: colors.muted, textAlign: 'center', marginTop: space.lg },
})
