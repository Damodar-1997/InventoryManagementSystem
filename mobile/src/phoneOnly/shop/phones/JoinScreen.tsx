import { useState } from 'react'
import { useT } from '../../../i18n'
import { Button, Card, ErrorBox, Field, Muted, Notice, Title } from '../../../ui'
import { useAppMode } from '../../modeContext'
import { Page, TextLink } from '../../widgets'
import { pickTextFile } from './files'
import { linkAvailable } from './link'
import { QrScanner } from './QrScanner'
import { joinWithFile, joinWithQr } from './staffPhone'

/**
 * "Join a shop (staff phone)" (design 11 §3): this phone becomes a staff phone of a shop whose owner's phone added it,
 * with the owner's QR code (over Wi-Fi) or a phone file and its code.
 */
export function JoinScreen({ onCancel }: { onCancel: () => void }) {
  const t = useT()
  const { setMode } = useAppMode()
  const [scanning, setScanning] = useState(false)
  const [file, setFile] = useState<{ text: string; name: string } | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (scanning) {
    return (
      <QrScanner
        help={t('Point the camera at the QR code on the owner’s phone')}
        onCancel={() => setScanning(false)}
        onScan={async (text) => {
          const mode = await joinWithQr(text)
          await setMode(mode)
        }}
      />
    )
  }

  return (
    <Page title={t('Join a shop (staff phone)')} subtitle={t('The shop owner adds this phone on their phone: More → Phones → Add a phone.')}>
      <Card>
        <Title>{t('Scan the owner’s phone')}</Title>
        <Muted>{t('Both phones on the same Wi-Fi, or this phone on the owner’s hotspot.')}</Muted>
        {!linkAvailable() ? <Notice tone="warning" message={t('This needs the new app. Use a phone file instead.')} /> : null}
        <Button label={t('Scan the owner’s phone')} disabled={!linkAvailable()} onPress={() => setScanning(true)} />
      </Card>
      <Card>
        <Title>{t('Open a phone file')}</Title>
        <Muted>{t('The owner sends you a phone file, and tells you its code.')}</Muted>
        <Button
          label={file ? file.name : t('Choose the phone file')}
          variant="outline"
          onPress={async () => {
            setError(null)
            setFile(await pickTextFile())
          }}
        />
        <Field label={t('Code for the phone file')} value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} placeholder="ABCD-2345" />
        <ErrorBox message={error} />
        <Button
          label={t('Join the shop')}
          busy={busy}
          disabled={!file || !code.trim()}
          onPress={async () => {
            if (!file) return
            setBusy(true)
            setError(null)
            try {
              await setMode(await joinWithFile(file.text, code))
            } catch (e) {
              setError(e instanceof Error ? t(e.message) : String(e))
              setBusy(false)
            }
          }}
        />
      </Card>
      <TextLink label={t('Back')} onPress={onCancel} />
    </Page>
  )
}
