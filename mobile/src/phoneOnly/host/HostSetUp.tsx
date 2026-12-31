import { newSigningKey } from '@ims/shared/licence'
import { useState } from 'react'
import { Alert, Linking } from 'react-native'
import { useT } from '../../i18n'
import { Button, Card, ErrorBox, Field, Muted, Notice, Segmented, Title } from '../../ui'
import { useAppMode } from '../modeContext'
import { randomBytes } from '../platform'
import { Page, TextLink } from '../widgets'
import { builtInKeys, githubBackupState, MIN_BACKUP_PASSWORD, restoreFromGithub, restoreHostBackup, setUpHost, type HostKeys } from './store'
import { AppValues } from './AppValues'

const MIN_HOST_PASSWORD = 10

type Way = 'new' | 'github' | 'text'

/**
 * Making this phone the app owner's (design 10 §5.1): a host password, a new signing key, the GitHub key, the secret
 * gist and the backup password for the automatic GitHub backup (ADR 0026). Or bringing it all back, from that GitHub
 * backup or from backup text.
 */
export function HostSetUpScreen({ onCancel, onDone }: { onCancel: () => void; onDone?: () => void }) {
  const t = useT()
  const { setMode } = useAppMode()
  // An app built with an owner's values already has an owner: bringing it back is the normal way, and a new set-up
  // would make a key that shops on this app cannot read.
  const builtFor = builtInKeys()
  const [way, setWay] = useState<Way>(builtFor ? 'github' : 'new')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [token, setToken] = useState('')
  const [backup, setBackup] = useState('')
  const [backupPassword, setBackupPassword] = useState('')
  const [backupAgain, setBackupAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [keys, setKeys] = useState<HostKeys | null>(null)
  const [onGithub, setOnGithub] = useState(false)

  if (keys) {
    return (
      <Page title={t('You are set up as the app owner')}>
        <Card>
          <Notice tone="success" message={t('The signing key and the licence list are ready.')} />
          {onGithub ? (
            <Notice tone="success" message={t('A locked copy is saved in your GitHub. It is updated each time you publish. To bring it back on any phone, you need your GitHub key and your backup password.')} />
          ) : (
            <Notice tone="warning" message={t('Your GitHub backup is not on yet. Turn it on in More → Back up host. If this phone is lost without a backup, every shop needs a new app and a new activation code.')} />
          )}
          <AppValues keys={keys} />
          <Button label={t('Continue')} onPress={() => (onDone ? onDone() : void setMode('host'))} />
        </Card>
      </Page>
    )
  }

  function confirmThenSubmit() {
    if (way !== 'new' || !builtFor) return void submit()
    Alert.alert(
      t('Make a new owner key?'),
      t('Shops with this app will not see any change you make, and every shop needs a new app and a new activation code. To keep your shops, use From GitHub.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        { text: t('Make a new key'), style: 'destructive', onPress: () => void submit() },
      ],
    )
  }

  async function submit() {
    if (password.length < MIN_HOST_PASSWORD) return setError(t('Use at least {n} characters.', { n: MIN_HOST_PASSWORD }))
    if (password !== again) return setError(t('The two passwords are not the same.'))
    setError(null)
    try {
      if (way === 'new') {
        if (!token.trim()) return setError(t('Paste your GitHub key.'))
        if (backupPassword.length < MIN_BACKUP_PASSWORD) return setError(t('The backup password needs at least {n} characters.', { n: MIN_BACKUP_PASSWORD }))
        if (backupPassword !== backupAgain) return setError(t('The two backup passwords are not the same.'))
        setBusy(true)
        const made = await setUpHost(password, token, newSigningKey(randomBytes).secretKey, backupPassword)
        const state = await githubBackupState()
        setOnGithub(state.on && !state.lastError)
        setKeys(made)
      } else if (way === 'github') {
        if (!token.trim()) return setError(t('Paste your GitHub key.'))
        if (!backupPassword) return setError(t('Type your backup password.'))
        setBusy(true)
        const made = await restoreFromGithub(token, backupPassword, password)
        setOnGithub(true)
        setKeys(made)
      } else {
        if (!backup.trim()) return setError(t('Paste the host backup text.'))
        setBusy(true)
        setKeys(await restoreHostBackup(backup, backupPassword, password))
      }
    } catch (e) {
      setError(e instanceof Error ? t(e.message) : String(e))
    } finally {
      setBusy(false)
    }
  }

  const githubKeyHelp = (
    <>
      <Muted>
        {t('On github.com: Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token. Under Account permissions, set Gists to Read and write. Copy the key and paste it here.')}
      </Muted>
      <TextLink label={t('Open GitHub tokens')} onPress={() => void Linking.openURL('https://github.com/settings/personal-access-tokens/new')} />
      <Field label={t('GitHub key')} value={token} onChangeText={setToken} autoCapitalize="none" autoCorrect={false} secureTextEntry />
    </>
  )

  return (
    <Page title={t('App owner')} subtitle={t('For the person who gives the app to shops. Shops do not need this.')}>
      <Segmented<Way>
        options={[
          { value: 'new', label: t('New set-up') },
          { value: 'github', label: t('From GitHub') },
          { value: 'text', label: t('Backup text') },
        ]}
        value={way}
        onChange={(value) => {
          setWay(value)
          setError(null)
        }}
      />
      {way === 'new' ? (
        <>
          {builtFor ? (
            <ErrorBox
              message={t('This app already belongs to you as the app owner. Use From GitHub to bring your owner data back. A new set-up makes a new key, and shops with this app will not see your changes.')}
            />
          ) : null}
          <Card>
            <Title>{t('1. Your GitHub key')}</Title>
            {githubKeyHelp}
          </Card>
          <Card>
            <Title>{t('2. A backup password')}</Title>
            <Muted>{t('The app keeps a locked copy of everything in your GitHub and updates it each time you publish. With your GitHub key and this password you can bring it all back on any phone.')}</Muted>
            <Notice tone="warning" message={t('Write this password down and keep it safe. Nobody can open the copy without it, not even the app.')} />
            <Field label={t('Backup password')} value={backupPassword} onChangeText={setBackupPassword} secureTextEntry hint={t('At least {n} characters.', { n: MIN_BACKUP_PASSWORD })} />
            <Field label={t('Backup password again')} value={backupAgain} onChangeText={setBackupAgain} secureTextEntry />
          </Card>
        </>
      ) : way === 'github' ? (
        <Card>
          <Title>{t('1. Your GitHub key and backup password')}</Title>
          <Muted>{t('Use the same GitHub account as before. A new GitHub key from that account works too.')}</Muted>
          {githubKeyHelp}
          <Field label={t('Backup password')} value={backupPassword} onChangeText={setBackupPassword} secureTextEntry />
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
        <Title>{way === 'new' ? t('3. A password for this phone') : t('2. A password for this phone')}</Title>
        <Muted>{t('Asked every time you open the app owner screens.')}</Muted>
        <Field label={t('Password')} value={password} onChangeText={setPassword} secureTextEntry hint={t('At least {n} characters.', { n: MIN_HOST_PASSWORD })} />
        <Field label={t('Password again')} value={again} onChangeText={setAgain} secureTextEntry />
        <ErrorBox message={error} />
        <Button label={way === 'new' ? t('Set up') : t('Restore')} busy={busy} onPress={confirmThenSubmit} />
      </Card>
      <TextLink label={t('Back')} onPress={onCancel} />
    </Page>
  )
}
