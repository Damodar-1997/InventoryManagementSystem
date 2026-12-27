import { formatDateTime } from '@ims/shared'
import { useEffect, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useAuth } from '../authContext'
import { fingerprintOn } from '../offline/lock'
import { endSession } from '../session'
import { colors, font, space } from '../theme'
import { Button, ErrorBox, Field, Muted, Screen } from '../ui'

/** No internet when the app opened: the PIN (or fingerprint) opens it with the access saved at the last sign-in. */
export function UnlockScreen() {
  const { state, unlock, unlockWithFingerprint } = useAuth()
  const [pin, setPin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [fingerprint, setFingerprint] = useState(false)

  useEffect(() => {
    void fingerprintOn().then((on) => {
      setFingerprint(on)
      if (on) void unlockWithFingerprint()
    })
    // Offered when the screen opens (the function changes only when the sign-in state does).
  }, [unlockWithFingerprint])

  if (state.status !== 'locked') return null
  const name = state.context.user.fullName.split(' ')[0]

  async function submit() {
    if (pin.length < 4 || busy) return
    setBusy(true)
    const check = await unlock(pin)
    setBusy(false)
    setPin('')
    if (!check.ok) setError(check.attemptsLeft > 0 ? `Wrong PIN. ${check.attemptsLeft} ${check.attemptsLeft === 1 ? 'try' : 'tries'} left.` : null)
  }

  return (
    <Screen>
      <View style={styles.head}>
        <Text style={styles.title}>Hello, {name}</Text>
        <Muted>{state.context.tenant?.displayName}</Muted>
      </View>
      <Muted>{`No internet. Type your PIN to bill offline. It works until ${formatDateTime(state.until.toISOString())}.`}</Muted>
      <Field label="PIN" value={pin} onChangeText={(t) => setPin(t.replace(/\D/g, ''))} keyboardType="number-pad" secureTextEntry maxLength={6} autoFocus onSubmitEditing={() => void submit()} />
      <ErrorBox message={error} />
      <Button label="Open" onPress={() => void submit()} busy={busy} disabled={pin.length < 4} />
      {fingerprint && <Button label="Use fingerprint" variant="outline" onPress={() => void unlockWithFingerprint()} />}
      <Button label="Sign in with password instead" variant="outline" onPress={() => void endSession(null)} />
      <Muted>Signing in with your password needs the internet. Bills waiting on this phone are kept.</Muted>
    </Screen>
  )
}

const styles = StyleSheet.create({
  head: { gap: space.xs, marginTop: space.xl },
  title: { fontSize: font.big, fontWeight: '700', color: colors.text },
})
