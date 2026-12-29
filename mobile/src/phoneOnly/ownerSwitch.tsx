import { useEffect, useState } from 'react'
import { useT } from '../i18n'
import { Button, Card, Muted, Title } from '../ui'
import { hostIsSetUp } from './host/store'
import { useAppMode } from './modeContext'
import { phoneCode, savedActivationCode } from './shop/licence'
import { TextLink } from './widgets'

/**
 * The app owner's own shop on the same phone (design 10 §5.7). The app owner side and the shop side keep their own data
 * (ims-host.db and ims-shop.db), so switching loses nothing. The switch shows only on a phone set up as the app owner:
 * shops never see it. The app owner side stays behind its own password, and the shop behind its own sign-in.
 */

async function openShop(setMode: (mode: 'shop' | 'start') => Promise<void>) {
  // Not activated yet: the "Use on this phone only" screen, which shows this phone's code and takes the activation code.
  await setMode((await savedActivationCode()) ? 'shop' : 'start')
}

/** App owner side, More tab: open the shop side of this phone. */
export function MyShopCard() {
  const t = useT()
  const { setMode } = useAppMode()
  return (
    <Card>
      <Title>{t('My own shop')}</Title>
      <Muted>{t('Use this phone also as your own shop. Add it under Shops with this phone’s code, like any shop. The shop’s data is kept apart from the app owner data.')}</Muted>
      <Button label={t('Open my shop')} variant="outline" onPress={() => void openShop(setMode)} />
    </Card>
  )
}

/** App owner password screen: go to the shop without opening the app owner side (for the shop's staff). */
export function OpenMyShopLink() {
  const t = useT()
  const { setMode } = useAppMode()
  return <TextLink label={t('Open the shop on this phone')} onPress={() => void openShop(setMode)} />
}

/** Shop side (sign-in, set-up and More): back to the app owner side, only on the app owner's phone. */
export function OpenOwnerSideLink() {
  const t = useT()
  const { setMode } = useAppMode()
  const [ownerPhone, setOwnerPhone] = useState(false)
  useEffect(() => {
    let alive = true
    void hostIsSetUp().then((yes) => alive && setOwnerPhone(yes))
    return () => {
      alive = false
    }
  }, [])
  if (!ownerPhone) return null
  return <TextLink label={t('Open the app owner side')} onPress={() => void setMode('host')} />
}

/** On the app owner's Add shop form: fill in this phone's own code, to make this phone the app owner's own shop. */
export function UseThisPhonesCode({ onCode }: { onCode: (code: string) => void }) {
  const t = useT()
  return <TextLink label={t('Use this phone’s code (my own shop)')} onPress={() => void phoneCode().then(onCode)} />
}
