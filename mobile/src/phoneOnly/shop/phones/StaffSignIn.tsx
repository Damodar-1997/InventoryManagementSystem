import { useState } from 'react'
import { useT } from '../../../i18n'
import { Button, Card, ErrorBox, Field, Muted, Title } from '../../../ui'
import { useAppMode } from '../../modeContext'
import { Page, TextLink } from '../../widgets'
import { joinWithShopCode } from './staffPhone'

/**
 * "Staff sign-in" (ADR 0029): a staff member's own phone joins the shop with the Shop code, their user name and the
 * password the owner gave them. The owner's phone must have made it ready (More → Users). Internet is needed this once.
 */
export function StaffSignInScreen({ onCancel }: { onCancel: () => void }) {
  const t = useT()
  const { setMode } = useAppMode()
  const [shopCode, setShopCode] = useState('')
  const [userName, setUserName] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  return (
    <Page title={t('Staff sign-in')} subtitle={t('For staff whose owner added them in the app. Ask your owner for the Shop code.')}>
      <Card>
        <Title>{t('Sign in with the Shop code')}</Title>
        <Muted>{t('The first time needs the internet. Then this phone works alone and syncs with the owner’s phone.')}</Muted>
        <Field label={t('Shop code')} value={shopCode} onChangeText={setShopCode} autoCapitalize="characters" autoCorrect={false} placeholder="7KQ-2M9" />
        <Field label={t('User name')} value={userName} onChangeText={setUserName} autoCapitalize="none" autoCorrect={false} />
        <Field label={t('Password')} value={password} onChangeText={setPassword} autoCapitalize="none" autoCorrect={false} secureTextEntry />
        <ErrorBox message={error} />
        <Button
          label={t('Sign in')}
          busy={busy}
          disabled={!shopCode.trim() || !userName.trim() || !password}
          onPress={async () => {
            setBusy(true)
            setError(null)
            try {
              await setMode(await joinWithShopCode(shopCode, userName, password))
            } catch (e) {
              setError(e instanceof Error ? t(e.message) : String(e))
              setBusy(false)
            }
          }}
        />
        <Muted>{t('After this, sign in once more with the same user name and password, and choose your own password.')}</Muted>
      </Card>
      <TextLink label={t('Back')} onPress={onCancel} />
    </Page>
  )
}
