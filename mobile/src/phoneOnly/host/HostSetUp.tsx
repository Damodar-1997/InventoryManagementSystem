import { newSigningKey } from '@ims/shared/licence'
import { useState } from 'react'
import { Linking } from 'react-native'
import { useT } from '../../i18n'
import { Button, Card, ErrorBox, Field, Muted, Notice, Segmented, Title } from '../../ui'
import { useAppMode } from '../modeContext'
import { randomBytes } from '../platform'
import { Page, TextLink } from '../widgets'
import { restoreHostBackup, setUpHost, type HostKeys } from './store'
import { AppValues } from './AppValues'

const MIN_HOST_PASSWORD = 10

/**
 * Making this phone the app owner's (design 10 §5.1): a host password, a new signing key, the GitHub key and the
 * secret gist. Or bringing it all back from a host backup.
 */
export function HostSetUpScreen({ onCancel, onDone }: { onCancel: () => void; onDone?: () => void }) {
  const t = useT()
  const { setMode } = useAppMode()
  const [way, setWay] = useState<'new' | 'restore'>('new')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [token, setToken] = useState('')
  const [backup, setBackup] = useState('')
  const [backupPassword, setBackupPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [keys, setKeys] = useState<HostKeys | null>(null)

  if (keys) {
    return (
      <Page title={t('You are set up as the app owner')}>
        <Card>
          <Notice tone="success" message={t('The signing key and the licence list are ready.')} />
          <AppValues keys={keys} />
          <Notice tone="warning" message={t('Make a host backup now (More → Back up host). If this phone is lost without a backup, every shop needs a new app and a new activation code.')} />
          <Button label={t('Continue')} onPress={() => (onDone ? onDone() : void setMode('host'))} />
        </Card>
      </Page>
    )
  }

  async function submit() {
    if (password.length < MIN_HOST_PASSWORD) return setError(t('Use at least {n} characters.', { n: MIN_HOST_PASSWORD }))
    if (password !== again) return setError(t('The two passwords are not the same.'))
    setBusy(true)
    setError(null)
    try {
      if (way === 'new') {
        if (!token.trim()) throw new Error('Paste your GitHub key.')
        setKeys(await setUpHost(password, token, newSigningKey(randomBytes).secretKey))
      } else {
        if (!backup.trim()) throw new Error('Paste the host backup text.')
        setKeys(await restoreHostBackup(backup, backupPassword, password))
      }
    } catch (e) {
      setError(e instanceof Error ? t(e.message) : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Page title={t('App owner')} subtitle={t('For the person who gives the app to shops. Shops do not need this.')}>
      <Segmented
        options={[
          { value: 'new', label: t('New set-up') },
          { value: 'restore', label: t('From a host backup') },
        ]}
        value={way}
        onChange={(value) => {
          setWay(value)
          setError(null)
        }}
      />
      {way === 'new' ? (
        <Card>
          <Title>{t('1. Your GitHub key')}</Title>
          <Muted>
            {t('On github.com: Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token. Under Account permissions, set Gists to Read and write. Copy the key and paste it here.')}
          </Muted>
          <TextLink label={t('Open GitHub tokens')} onPress={() => void Linking.openURL('https://github.com/settings/personal-access-tokens/new')} />
          <Field label={t('GitHub key')} value={token} onChangeText={setToken} autoCapitalize="none" autoCorrect={false} secureTextEntry />
        </Card>
      ) : (
        <Card>
          <Title>{t('1. Your host backup')}</Title>
          <Muted>{t('Paste the backup text you saved, and its backup password.')}</Muted>
          <Field label={t('Host backup')} value={backup} onChangeText={setBackup} autoCapitalize="none" autoCorrect={false} multiline />
          <Field label={t('Backup password')} value={backupPassword} onChangeText={setBackupPassword} secureTextEntry />
        </Card>
      )}
      <Card>
        <Title>{t('2. A password for this phone')}</Title>
        <Muted>{t('Asked every time you open the app owner screens.')}</Muted>
        <Field label={t('Password')} value={password} onChangeText={setPassword} secureTextEntry hint={t('At least {n} characters.', { n: MIN_HOST_PASSWORD })} />
        <Field label={t('Password again')} value={again} onChangeText={setAgain} secureTextEntry />
        <ErrorBox message={error} />
        <Button label={way === 'new' ? t('Set up') : t('Restore')} busy={busy} onPress={() => void submit()} />
      </Card>
      <TextLink label={t('Back')} onPress={onCancel} />
    </Page>
  )
}
