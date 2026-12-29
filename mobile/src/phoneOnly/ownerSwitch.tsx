import { useT } from '../i18n'
import { Button, Card, Muted, Title } from '../ui'
import { useAppMode } from './modeContext'
import { usePhoneSides } from './phoneSides'
import { phoneCode, savedActivationCode } from './shop/licence'
import { TextLink } from './widgets'

/**
 * The app owner's own shop on the same phone (design 10 §5.7). The app owner side and the shop side keep their own data
 * (ims-host.db and ims-shop.db), so switching loses nothing. Once the shop is set up, the Switch card (appSwitch.tsx)
 * moves between them; the app owner side stays behind its own password, and the shop behind its own sign-in.
 */

async function openShop(setMode: (mode: 'shop' | 'start') => Promise<void>) {
  // Not activated yet: the "Use on this phone only" screen, which shows this phone's code and takes the activation code.
  await setMode((await savedActivationCode()) ? 'shop' : 'start')
}

/** App owner side, More tab: make this phone also the owner's own shop (until it is one; then Switch opens it). */
export function MyShopCard() {
  const t = useT()
  const { setMode } = useAppMode()
  const sides = usePhoneSides()
  if (!sides || sides.shop) return null
  return (
    <Card>
      <Title>{t('My own shop')}</Title>
      <Muted>{t('Use this phone also as your own shop. Add it under Shops with this phone’s code, like any shop. The shop’s data is kept apart from the app owner data.')}</Muted>
      <Button label={t('Open my shop')} variant="outline" onPress={() => void openShop(setMode)} />
    </Card>
  )
}

/** On the app owner's Add shop form: fill in this phone's own code, to make this phone the app owner's own shop. */
export function UseThisPhonesCode({ onCode }: { onCode: (code: string) => void }) {
  const t = useT()
  return <TextLink label={t('Use this phone’s code (my own shop)')} onPress={() => void phoneCode().then(onCode)} />
}
