import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Alert } from 'react-native'
import { useLanguage, useT } from '../../i18n'
import { Button, Card, ErrorBox, Field, Muted, Notice, Row, Title } from '../../ui'
import { isOwner } from './backup'
import { confirmOwnerEmail, emailCodesReady, maskEmail, ownerEmail, removeOwnerEmail, sendEmailCheckCode } from './emailCode'

/**
 * The Owner's e-mail for "Forgot password?" (ADR 0028), on the owner's main phone. The address is saved only after
 * the code sent to it is typed back, so a mistyped address is never kept.
 */
export function OwnerEmailCard({ userId }: { userId: string }) {
  const t = useT()
  const language = useLanguage()
  const info = useQuery({
    queryKey: ['shop', 'ownerEmail', userId],
    queryFn: async () => ({ owner: await isOwner(userId), saved: await ownerEmail() }),
  })
  const [editing, setEditing] = useState(false)
  const [email, setEmail] = useState('')
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  if (!emailCodesReady() || !info.data?.owner) return null
  const saved = info.data.saved

  async function run(work: () => Promise<void>) {
    setBusy(true)
    setError(null)
    try {
      await work()
    } catch (e) {
      setError(e instanceof Error ? t(e.message) : String(e))
    } finally {
      setBusy(false)
    }
  }

  const sendCode = () =>
    run(async () => {
      await sendEmailCheckCode(email, language)
      setSentTo(email.trim().toLowerCase())
      setCode('')
    })

  if (saved && !editing) {
    return (
      <Card>
        <Title>{t('E-mail for forgot password')}</Title>
        <Row label={t('E-mail')} value={saved.email} />
        {done ? <Notice tone="success" message={t('Saved. If you forget your password, a code comes to this e-mail.')} /> : null}
        <Button label={t('Change e-mail')} variant="outline" onPress={() => (setEditing(true), setDone(false), setEmail(''), setSentTo(null))} />
        <Button
          label={t('Remove e-mail')}
          variant="outline"
          onPress={() =>
            Alert.alert(t('Remove e-mail?'), t('Forgot password will not send codes any more.'), [
              { text: t('Cancel'), style: 'cancel' },
              { text: t('Remove'), style: 'destructive', onPress: () => void removeOwnerEmail(userId).then(() => info.refetch()) },
            ])
          }
        />
      </Card>
    )
  }

  return (
    <Card>
      <Title>{t('E-mail for forgot password')}</Title>
      <Muted>{t('If you forget your password, the app sends a 6-digit code to this e-mail. Internet is needed.')}</Muted>
      {sentTo ? (
        <>
          <Notice message={t('We sent a code to {email}. Check your Spam folder too.', { email: maskEmail(sentTo) })} />
          <Field label={t('Code from the e-mail')} value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} />
          <ErrorBox message={error} />
          <Button
            label={t('Save e-mail')}
            busy={busy}
            onPress={() =>
              void run(async () => {
                await confirmOwnerEmail(userId, code)
                setEditing(false)
                setSentTo(null)
                setDone(true)
                await info.refetch()
              })
            }
          />
          <Button label={t('Send code again')} variant="outline" disabled={busy} onPress={() => void sendCode()} />
        </>
      ) : (
        <>
          <Field label={t('E-mail')} value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} />
          <ErrorBox message={error} />
          <Button label={t('Send code')} busy={busy} onPress={() => void sendCode()} />
        </>
      )}
      {saved ? <Button label={t('Cancel')} variant="outline" onPress={() => (setEditing(false), setError(null))} /> : null}
    </Card>
  )
}
