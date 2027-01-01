import { useEffect, useState } from 'react'
import { Alert } from 'react-native'
import { useT } from '../i18n'
import { LanguageChooser } from '../LanguageChooser'
import { Button, Card, ErrorBox, Field, Muted, Notice, Title } from '../ui'
import { HostSetUpScreen } from './host/HostSetUp'
import { hostIsSetUp } from './host/store'
import { useAppMode } from './modeContext'
import { licenceConfig, mailUrl } from './platform'
import { activate, OtherShopOnPhone, phoneCode } from './shop/licence'
import { JoinScreen } from './shop/phones/JoinScreen'
import { StaffSignInScreen } from './shop/phones/StaffSignIn'
import { CodeBox, Page, TextLink } from './widgets'

/**
 * "Use on this phone only" (design 10 §4.1): the shop types the activation code the app owner sent. The phone's own
 * code is shown below it, only for an app owner who locks the shop to one phone (ADR 0025). The app owner sets up their
 * own phone from here too.
 */
export function StartScreen() {
  const t = useT()
  const { setMode } = useAppMode()
  const [code, setCode] = useState('')
  const [activation, setActivation] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [host, setHost] = useState(false)
  const [join, setJoin] = useState(false)
  const [staff, setStaff] = useState(false)
  const ready = licenceConfig() !== null

  useEffect(() => {
    void phoneCode().then(setCode)
  }, [])

  if (host) return <HostSetUpScreen onCancel={() => setHost(false)} />
  if (join) return <JoinScreen onCancel={() => setJoin(false)} />
  if (staff) return <StaffSignInScreen onCancel={() => setStaff(false)} />

  return (
    <Page title={t('Use on this phone only')} subtitle={t('No server needed. All your shop’s data stays on this phone.')}>
      <LanguageChooser signedIn={false} />
      {!ready ? <Notice tone="warning" message={t('This app version is not ready for phone-only use. Ask the app owner for the right app.')} /> : null}
      <Card>
        <Title>{t('Type your activation code')}</Title>
        <Muted>{t('The app owner sends it to you (WhatsApp or SMS).')}</Muted>
        <Field
          label={t('Activation code')}
          value={activation}
          onChangeText={setActivation}
          autoCapitalize="characters"
          autoCorrect={false}
          hint={t('20 letters and numbers, like ABCDE-23456-FGHJK-78901. Internet is needed this once.')}
        />
        <ErrorBox message={error} />
        <Button
          label={t('Activate')}
          busy={busy}
          disabled={!ready}
          onPress={async () => {
            const run = async (replaceOtherShop: boolean) => {
              setBusy(true)
              setError(null)
              try {
                await activate(activation, replaceOtherShop)
                await setMode('shop')
              } catch (e) {
                setBusy(false)
                if (e instanceof OtherShopOnPhone) {
                  // A different shop's data is still here: it must never open under the new code. Ask before deleting it.
                  const message = [t('This phone still has another shop’s data: its users, bills and products. The new shop starts empty, so that data will be deleted from this phone. Need it? Tap Cancel and save a backup first.')]
                  if (e.shopName) message.push(t('Old shop: {name}', { name: e.shopName }))
                  Alert.alert(t('Delete the old shop from this phone?'), message.join('\n\n'), [
                    { text: t('Cancel'), style: 'cancel' },
                    { text: t('Delete and activate'), style: 'destructive', onPress: () => void run(true) },
                  ])
                  return
                }
                setError(e instanceof Error ? t(e.message) : String(e))
              }
            }
            await run(false)
          }}
        />
      </Card>
      {mailUrl() ? (
        <Card>
          <Title>{t('Are you staff of a shop?')}</Title>
          <Muted>{t('Sign in with the Shop code, user name and password your owner gave you.')}</Muted>
          <Button label={t('Staff sign-in')} variant="outline" onPress={() => setStaff(true)} />
        </Card>
      ) : null}
      {code ? (
        <Card>
          <Muted>{t('Only if the app owner asks for it:')}</Muted>
          <CodeBox label={t('This phone’s code')} code={code} shareMessage={t('Smart Inventory phone code: {code}', { code })} />
        </Card>
      ) : null}
      <TextLink label={t('Join a shop (staff phone)')} onPress={() => setJoin(true)} />
      <TextLink label={t('Sign in to a server instead')} onPress={() => void setMode('server')} />
      <TextLink
        label={t('I am the app owner')}
        // Already set up on this phone (testing both sides on one phone): open it, never set it up again over the old keys.
        onPress={async () => ((await hostIsSetUp()) ? void setMode('host') : setHost(true))}
      />
    </Page>
  )
}
