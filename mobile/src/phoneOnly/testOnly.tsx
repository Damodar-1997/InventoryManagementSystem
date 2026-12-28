import * as SecureStore from 'expo-secure-store'
import { useState } from 'react'
import { Alert } from 'react-native'
import { Button, Card, Muted, Title } from '../ui'
import { useAppMode } from './modeContext'
import { deleteShopDatabase } from './shop/db'
import { phoneCode, savedActivationCode } from './shop/licence'
import { TextLink } from './widgets'

/**
 * Test only: lets one phone play both the app owner and a shop. Shown only while the app runs from the developer's PC
 * (__DEV__, e.g. Expo Go with Visual Studio's "phone" profile), never in the APK given to shops, where a phone stays
 * what it became. Both sides keep their own data (ims-host.db and ims-shop.db), so switching loses nothing; the
 * phone's code stays the same. The words are English only, as no shop ever sees them.
 */
const testOnly = __DEV__

/** The app owner's side: open the shop side of this same phone. */
export function TestOnlyHostCard() {
  const { setMode } = useAppMode()
  if (!testOnly) return null
  return (
    <Card>
      <Title>Test only: one phone</Title>
      <Muted>Shown only when the app runs from Visual Studio. Your app owner data stays; come back from the shop’s More tab or sign-in screen.</Muted>
      <Button
        label="Open the shop side"
        variant="outline"
        onPress={async () => {
          // Not activated yet: the "Use on this phone only" screen, which takes the activation code.
          await setMode((await savedActivationCode()) ? 'shop' : 'start')
        }}
      />
    </Card>
  )
}

/** The shop's side: back to the app owner, or start the shop again from the activation code. */
export function TestOnlyShopCard() {
  const { setMode } = useAppMode()
  const [busy, setBusy] = useState(false)
  if (!testOnly) return null

  const startAgain = () =>
    Alert.alert('Start this shop again?', 'Test only. Deletes this shop’s data on this phone (users, licence, everything). The app owner data stays.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete and start again',
        style: 'destructive',
        onPress: async () => {
          setBusy(true)
          await SecureStore.deleteItemAsync('ims.shop.session')
          await SecureStore.deleteItemAsync('ims.shop.activationCode')
          await deleteShopDatabase()
          await setMode('start')
        },
      },
    ])

  return (
    <Card>
      <Title>Test only: one phone</Title>
      <Muted>Shown only when the app runs from Visual Studio. This shop’s data stays when you switch.</Muted>
      <Button label="Open the app owner side" variant="outline" onPress={() => void setMode('host')} />
      <Button label="Start this shop again" variant="danger" busy={busy} onPress={startAgain} />
    </Card>
  )
}

/** On the app owner's Add shop form: fill in this phone's own code, to make this phone the shop. */
export function UseThisPhonesCode({ onCode }: { onCode: (code: string) => void }) {
  if (!testOnly) return null
  return <TextLink label="Test only: use this phone’s code" onPress={() => void phoneCode().then(onCode)} />
}
