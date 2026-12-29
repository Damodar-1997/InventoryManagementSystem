import * as SecureStore from 'expo-secure-store'
import { useState } from 'react'
import { Alert } from 'react-native'
import { Button, Card, Muted, Title } from '../ui'
import { useAppMode } from './modeContext'
import { deleteShopDatabase } from './shop/db'

/**
 * Test only: start a shop again on this phone. Shown only while the app runs from the developer's PC (__DEV__, e.g.
 * Expo Go with Visual Studio's "phone" profile), never in the APK given to shops. Switching between the app owner side
 * and the shop side is a real feature now (ownerSwitch.tsx). The words are English only, as no shop ever sees them.
 */
const testOnly = __DEV__

/** The shop's side: start the shop again from the activation code. */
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
      <Title>Test only</Title>
      <Muted>Shown only when the app runs from Visual Studio.</Muted>
      <Button label="Start this shop again" variant="danger" busy={busy} onPress={startAgain} />
    </Card>
  )
}
