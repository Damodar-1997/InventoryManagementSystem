import { formatDateTime } from '@ims/shared'
import { useFocusEffect, useNavigation } from '@react-navigation/native'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useState } from 'react'
import { View } from 'react-native'
import { useT } from '../../../i18n'
import { sheet, space } from '../../../theme'
import { Button, Card, ErrorBox, Muted, Notice, Row, Screen, Title } from '../../../ui'
import { useLicence } from '../licenceContext'
import { pickTextFile } from './files'
import { internetSyncAvailable, internetSyncSetting, internetSyncStatus, syncOverInternet } from './internetSync'
import { linkAvailable } from './link'
import { syncRole } from './role'
import { daysSince, makeSyncFile, openReplyFile, syncDirect, type SyncDone } from './staffPhone'
import type { SyncReport } from './syncData'

/** Days without a sync before the Home screen reminds the staff phone (design 11 §8). */
export const SYNC_REMINDER_DAYS = 2

/** What a sync brought, for both phones (design 11 §8). */
export function SyncReportCard({ title, report }: { title: string; report: SyncReport }) {
  const t = useT()
  return (
    <Card>
      <Title>{title}</Title>
      <Row label={t('Bills')} value={String(report.bills)} />
      <Row label={t('Payments')} value={String(report.payments)} />
      {report.belowZero.length > 0 ? (
        <Notice tone="warning" message={t('Below zero after the sync (correct them with Record stock): {list}', { list: report.belowZero.map((p) => `${p.name} (${p.quantity})`).join(', ') })} />
      ) : null}
      {report.overLimit.length > 0 ? <Notice tone="warning" message={t('Over their credit limit: {list}', { list: report.overLimit.map((c) => c.name).join(', ') })} /> : null}
      {report.waiting > 0 ? <Muted>{t('New products waiting for the owner: {n}', { n: report.waiting })}</Muted> : null}
    </Card>
  )
}

/** A sync phone's Sync page: directly over Wi-Fi, or with files. */
export function SyncScreen() {
  const t = useT()
  const navigation = useNavigation()
  const licence = useLicence()
  const queryClient = useQueryClient()
  const role = useQuery({ queryKey: ['shop', 'syncRole'], queryFn: syncRole })
  const net = useQuery({ queryKey: ['shop', 'internetSync'], queryFn: async () => ({ on: (await internetSyncSetting()).on, status: await internetSyncStatus() }), refetchInterval: 30_000 })
  const [busy, setBusy] = useState<'internet' | 'direct' | 'file' | 'reply' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<SyncDone | null>(null)
  const [fileSent, setFileSent] = useState(false)
  const [sentOnly, setSentOnly] = useState(false)

  // Back from scanning the owner's phone again: its new address is saved.
  const { refetch } = role
  const { refetch: refetchNet } = net
  useFocusEffect(
    useCallback(() => {
      void refetch()
      void refetchNet()
    }, [refetch, refetchNet]),
  )

  const run = async (which: 'internet' | 'direct' | 'file' | 'reply', work: () => Promise<SyncDone | null>) => {
    setBusy(which)
    setError(null)
    setDone(null)
    setSentOnly(false)
    try {
      const result = await work()
      if (result) {
        setDone(result)
        await licence.reload()
        void queryClient.invalidateQueries()
      }
    } catch (e) {
      setError(e instanceof Error ? t(e.message) : String(e))
    } finally {
      setBusy(null)
      void refetchNet()
    }
  }

  const r = role.data
  return (
    <Screen>
      <Card>
        <Title>{t('Sync with owner’s phone')}</Title>
        <Row label={t('Last sync')} value={r?.lastSyncAt ? formatDateTime(r.lastSyncAt) : t('Not yet')} />
        {r ? <Row label={t('Bill numbers')} value={`${r.series}/…`} /> : null}
        <Muted>{t('Sends this phone’s bills, payments, customers and new products; brings the new prices, products, stock and users.')}</Muted>
      </Card>
      <ErrorBox message={error} />

      {internetSyncAvailable() ? (
        <Card>
          <Title>{t('Over the internet')}</Title>
          {net.data?.on === false ? (
            <Muted>{t('The owner has switched this off. Use Wi-Fi or a file.')}</Muted>
          ) : (
            <>
              <Muted>{t('From anywhere, on Wi-Fi or mobile data. It happens by itself every few minutes while the app is open. The owner’s phone must be online too.')}</Muted>
              <Row label={t('Last checked')} value={net.data?.status.at ? formatDateTime(net.data.status.at) : t('Not yet')} />
              {net.data?.status.error && busy !== 'internet' ? <Notice tone="warning" message={t(net.data.status.error)} /> : null}
              <Button
                label={t('Sync now')}
                busy={busy === 'internet'}
                disabled={busy !== null}
                onPress={() =>
                  void run('internet', async () => {
                    const result = await syncOverInternet(true)
                    if (!result.done) setSentOnly(true)
                    return result.done
                  })
                }
              />
              {sentOnly && !done ? <Muted>{t('Sent. The owner’s phone takes it when it is online, and its answer comes back by itself.')}</Muted> : null}
            </>
          )}
        </Card>
      ) : null}

      <Card>
        <Title>{t('Over Wi-Fi')}</Title>
        <Muted>{t('Both phones on the same Wi-Fi (or this phone on the owner’s hotspot), with the shop app open on the owner’s phone.')}</Muted>
        {!linkAvailable() ? <Notice tone="warning" message={t('This needs the new app. Use sync by file below.')} /> : null}
        <Button label={t('Sync now')} busy={busy === 'direct'} disabled={!linkAvailable() || busy !== null} onPress={() => void run('direct', () => syncDirect())} />
        <Button label={t('Scan the owner’s phone again')} variant="outline" disabled={!linkAvailable()} onPress={() => navigation.navigate('ShopScanQr', { purpose: 'syncAddress' })} />
      </Card>

      <Card>
        <Title>{t('By file')}</Title>
        <Muted>{t('1. Send the sync file to the owner (Quick Share works without internet). 2. The owner opens it on the Phones page and sends you a reply file. 3. Open the reply file here.')}</Muted>
        <Button
          label={t('Send as a file')}
          variant="outline"
          busy={busy === 'file'}
          disabled={busy !== null}
          onPress={() =>
            void run('file', async () => {
              await makeSyncFile()
              setFileSent(true)
              return null
            })
          }
        />
        {fileSent ? <Muted>{t('Now wait for the owner’s reply file.')}</Muted> : null}
        <Button
          label={t('Open the reply file')}
          variant="outline"
          busy={busy === 'reply'}
          disabled={busy !== null}
          onPress={() =>
            void run('reply', async () => {
              const file = await pickTextFile()
              return file ? openReplyFile(file.text) : null
            })
          }
        />
      </Card>

      {done ? (
        <>
          <Notice tone="success" message={t('Synced.')} />
          <SyncReportCard title={t('The owner’s phone took')} report={done.sent} />
          <SyncReportCard title={t('This phone took')} report={done.received} />
        </>
      ) : null}
    </Screen>
  )
}

/** Home on a sync phone: "Not synced for 2 days." */
export function SyncReminder() {
  const t = useT()
  const navigation = useNavigation()
  const role = useQuery({ queryKey: ['shop', 'syncRole'], queryFn: syncRole, staleTime: 60_000 })
  const days = daysSince(role.data?.lastSyncAt ?? null)
  if (days === null || days < SYNC_REMINDER_DAYS) return null
  return (
    <View style={styles.reminder}>
      <Notice tone="warning" message={t('Not synced for {n} days. Sync with the owner’s phone.', { n: days })} />
      <Button label={t('Sync now')} variant="outline" onPress={() => navigation.navigate('ShopSync')} />
    </View>
  )
}

const styles = sheet(() => ({
  reminder: { paddingHorizontal: space.lg, paddingTop: space.sm, gap: space.sm },
}))
