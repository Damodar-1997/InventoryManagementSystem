import { formatDateTime, formatMoney } from '@ims/shared'
import { pairingQr } from '@ims/shared/licence'
import { useNavigation } from '@react-navigation/native'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Alert, Switch } from 'react-native'
import { messageOf } from '../../../errors'
import { colors } from '../../../theme'
import { useT } from '../../../i18n'
import { QrCode } from '../../../QrCode'
import { api } from '../../../session'
import { Badge, Button, Card, Chips, Empty, ErrorBox, Field, ListItem, Loading, Muted, Notice, Row, Screen, Title } from '../../../ui'
import { CodeBox } from '../../widgets'
import type { WaitingProduct } from '../engine/catalog'
import { useLicence } from '../licenceContext'
import { pickTextFile } from './files'
import { internetSyncAvailable, internetSyncSetting, internetSyncStatus, setInternetSync, syncOverInternet, tellRemoved } from './internetSync'
import { linkAvailable, wifiAddress } from './link'
import { FEATURE_OF, listPhones, makePairingFile, openSyncFile, phonesLeft, removePhone, startPairing, stopPairing, type PairingShown, type PhoneView } from './mainPhone'
import type { PhoneKind } from './role'
import { removeJoinPackageOfPhone, savedShopCode, showShopCode, staffSignInReady } from './shopCode'
import { SyncReportCard } from './SyncScreens'
import type { SyncReport } from './syncData'

/** The owner's Phones page (design 11 §3, §8): the shop's staff phones, sync files and new products to approve. */
export function PhonesScreen() {
  const t = useT()
  const navigation = useNavigation()
  const licence = useLicence()
  const queryClient = useQueryClient()
  const phones = useQuery({ queryKey: ['shop', 'phones'], queryFn: listPhones })
  const left = useQuery({ queryKey: ['shop', 'phones', 'left', licence.entry?.phonesAllowed], queryFn: () => phonesLeft(licence.entry) })
  const address = useQuery({ queryKey: ['shop', 'phones', 'address'], queryFn: wifiAddress })
  const waiting = useQuery({ queryKey: ['shop', 'products', 'waiting'], queryFn: () => api.getJson<WaitingProduct[]>('/api/v1/shop/products/waiting') })
  const shopCode = useQuery({ queryKey: ['shop', 'shopCode'], queryFn: savedShopCode })
  const [report, setReport] = useState<{ phone: string; report: SyncReport } | null>(null)
  const [error, setError] = useState<string | null>(null)

  const openFile = useMutation({
    mutationFn: async () => {
      const file = await pickTextFile()
      return file ? openSyncFile(file.text) : null
    },
    onSuccess: (result) => {
      if (!result) return
      setReport({ phone: result.phone, report: result.report })
      void queryClient.invalidateQueries()
    },
    onError: (e) => setError(t(messageOf(e))),
  })

  if (phones.isLoading) return <Loading />
  const active = (phones.data ?? []).filter((p) => p.status === 'active')
  const removed = (phones.data ?? []).filter((p) => p.status === 'removed')

  return (
    <Screen refreshing={phones.isRefetching} onRefresh={() => void queryClient.invalidateQueries({ queryKey: ['shop'] })}>
      {!linkAvailable() ? <Notice tone="warning" message={t('The Wi-Fi link needs the new app on this phone. Sync by file still works.')} /> : null}
      <Card>
        <Title>{t('Staff phones')}</Title>
        <Row label={t('Phones allowed')} value={String(licence.entry?.phonesAllowed ?? 1)} />
        <Muted>{t('The owner’s phone counts as one. Ask the app owner for more.')}</Muted>
        <Button label={t('Add a phone')} disabled={(left.data ?? 0) <= 0} onPress={() => navigation.navigate('ShopAddPhone')} />
      </Card>

      {staffSignInReady(licence.entry) ? (
        <Card>
          <Title>{t('Staff sign-in on their own phone')}</Title>
          {shopCode.data ? (
            <CodeBox
              label={t('Shop code')}
              code={showShopCode(shopCode.data)}
              shareMessage={t('Shop code for the SIMS app: {code}. Open the app → Use on this phone only → Staff sign-in.', { code: showShopCode(shopCode.data) })}
            />
          ) : null}
          <Muted>
            {t('Easiest way: More → Users. When you add a person or reset their password, keep "Let them sign in on their own phone" ticked. Then tell them the Shop code, their user name and the password.')}
          </Muted>
          <Muted>{t('On their phone: Use on this phone only → Staff sign-in. It works once, for 30 days. Each one takes a place in Phones allowed.')}</Muted>
        </Card>
      ) : null}

      {internetSyncAvailable() && active.some((p) => p.kind === 'sync') ? <InternetSyncCard /> : null}

      {active.length === 0 ? <Empty icon="phone" message={t('No staff phones yet.')} /> : null}
      {active.map((p) => (
        <PhoneCard key={p.id} phone={p} onRemoved={() => void queryClient.invalidateQueries({ queryKey: ['shop', 'phones'] })} />
      ))}

      <Card>
        <Title>{t('New products')}</Title>
        <Muted>{t('Products added on staff phones wait for you. They are not sold until you approve them.')}</Muted>
        <ListItem title={t('Waiting for you')} right={String(waiting.data?.length ?? 0)} onPress={() => navigation.navigate('ShopNewProducts')} />
      </Card>

      <Card>
        <Title>{t('Sync by file')}</Title>
        <Muted>{t('Open the sync file a staff phone sent you. The app merges it and makes a reply file to send back.')}</Muted>
        <ErrorBox message={error} />
        <Button label={t('Open a sync file')} variant="outline" busy={openFile.isPending} onPress={() => openFile.mutate()} />
      </Card>
      {report ? <SyncReportCard title={t('Synced with {name}', { name: report.phone })} report={report.report} /> : null}

      <Card>
        <Title>{t('This phone’s address')}</Title>
        {address.data ? (
          <>
            <QrCode value={pairingQr({ v: 1, address: address.data, pairing: '', key: '', expiresAt: 0 })} label={t('This phone’s address')} />
            <Muted>{t('If a staff phone can’t reach this phone, it scans this code again. Keep the shop app open on this phone.')}</Muted>
            <Row label={t('Address')} value={address.data} />
          </>
        ) : (
          <Muted>{t('This phone is not on Wi-Fi. Turn on Wi-Fi or this phone’s hotspot for live phones and direct sync.')}</Muted>
        )}
      </Card>

      {removed.length > 0 ? (
        <Card>
          <Title>{t('Removed phones')}</Title>
          {removed.map((p) => (
            <ListItem key={p.id} title={p.name} subtitle={p.series ?? t('Live')} />
          ))}
        </Card>
      ) : null}
    </Screen>
  )
}

/** The owner's switch and Sync now for internet sync (ADR 0031). */
function InternetSyncCard() {
  const t = useT()
  const queryClient = useQueryClient()
  const setting = useQuery({ queryKey: ['shop', 'internetSync', 'setting'], queryFn: internetSyncSetting })
  const status = useQuery({ queryKey: ['shop', 'internetSync', 'status'], queryFn: internetSyncStatus, refetchInterval: 30_000 })
  const [reports, setReports] = useState<{ phone: string; report: SyncReport }[] | null>(null)
  const now = useMutation({
    mutationFn: () => syncOverInternet(true),
    onSuccess: (result) => {
      setReports(result.reports)
      void queryClient.invalidateQueries()
    },
    onSettled: () => void status.refetch(),
  })
  const toggle = useMutation({
    mutationFn: (on: boolean) => setInternetSync(on),
    onSuccess: () => void setting.refetch(),
  })
  const on = toggle.isPending ? !!toggle.variables : (setting.data?.on ?? true)
  const s = status.data
  return (
    <Card>
      <Title>{t('Sync over the internet')}</Title>
      <ListItem title={t('Staff phones sync from anywhere')} subtitle={t('By itself every few minutes while the app is open, on Wi-Fi or mobile data.')} right={<Switch value={on} onValueChange={(v) => toggle.mutate(v)} trackColor={{ true: colors.primary }} />} />
      {on ? (
        <>
          <Row label={t('Last checked')} value={s?.at ? formatDateTime(s.at) : t('Not yet')} />
          <Row label={t('Last change')} value={s?.changedAt ? formatDateTime(s.changedAt) : t('Not yet')} />
          {s?.error ? <Notice tone="warning" message={t(s.error)} /> : null}
          <Button label={t('Sync now')} variant="outline" busy={now.isPending} onPress={() => now.mutate()} />
          <ErrorBox message={now.error ? t(messageOf(now.error)) : null} />
          {reports?.map((r) => <SyncReportCard key={r.phone} title={t('Synced with {name}', { name: r.phone })} report={r.report} />)}
          {reports && reports.length === 0 && !now.error ? <Muted>{t('Nothing new from the staff phones.')}</Muted> : null}
        </>
      ) : (
        <Muted>{t('Off: staff phones sync only over Wi-Fi or by file.')}</Muted>
      )}
    </Card>
  )
}

function PhoneCard({ phone, onRemoved }: { phone: PhoneView; onRemoved: () => void }) {
  const t = useT()
  return (
    <Card>
      <Title>{phone.name}</Title>
      <Badge label={phone.kind === 'live' ? t('Live over Wi-Fi') : t('Works alone, syncs later')} tone="neutral" />
      {phone.series ? <Row label={t('Bill numbers')} value={`${phone.series}/…`} /> : null}
      {phone.kind === 'sync' ? <Row label={t('Last sync')} value={phone.lastSyncAt ? formatDateTime(phone.lastSyncAt) : t('Not yet')} /> : <Row label={t('Last used')} value={phone.lastSeenAt ? formatDateTime(phone.lastSeenAt) : t('Not yet')} />}
      <Button
        label={t('Remove')}
        variant="danger"
        onPress={() =>
          Alert.alert(
            t('Remove {name}?', { name: phone.name }),
            phone.kind === 'sync' ? t('This phone stops working with the shop. Bills on it that were never synced are lost. Sync it first.') : t('This phone stops working with the shop at once.'),
            [
              { text: t('Cancel'), style: 'cancel' },
              {
                text: t('Remove'),
                style: 'destructive',
                onPress: async () => {
                  await removePhone(phone.id)
                  await removeJoinPackageOfPhone(phone.id)
                  void tellRemoved(phone.id)
                  onRemoved()
                },
              },
            ],
          )
        }
      />
    </Card>
  )
}

/** Adding a staff phone: a QR code to scan (Wi-Fi link), or a phone file with a one-time code. */
export function AddPhoneScreen() {
  const t = useT()
  const licence = useLicence()
  const queryClient = useQueryClient()
  const features = licence.entry?.features ?? []
  const kinds = (['live', 'sync'] as PhoneKind[]).filter((k) => features.includes(FEATURE_OF[k]))
  const [kind, setKind] = useState<PhoneKind>(kinds[0] ?? 'sync')
  const [name, setName] = useState('')
  const [shown, setShown] = useState<PairingShown | null>(null)
  const [fileCode, setFileCode] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => () => stopPairing(), [])

  if (kinds.length === 0) return <Screen><Notice tone="warning" message={t('Staff phones are not switched on for your shop. Ask the app owner.')} /></Screen>

  const run = async (work: () => Promise<void>) => {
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

  return (
    <Screen>
      <Card>
        <Chips
          label={t('Kind of phone')}
          options={kinds.map((k) => ({ value: k, label: k === 'live' ? t('Live over Wi-Fi') : t('Work alone, sync later') }))}
          value={kind}
          onChange={(k) => {
            setKind(k)
            setShown(null)
            setFileCode(null)
          }}
        />
        <Muted>
          {kind === 'live'
            ? t('Works on this phone’s data over the shop’s Wi-Fi. This phone must stay on, with the shop app open.')
            : t('Keeps its own copy and works without Wi-Fi. Sync it with this phone at the end of the day.')}
        </Muted>
        <Field label={t('Phone name')} value={name} onChangeText={setName} placeholder={t('Counter 2')} maxLength={40} />
        <ErrorBox message={error} />
        <Button
          label={t('Show the QR code')}
          busy={busy}
          disabled={!linkAvailable()}
          onPress={() =>
            void run(async () => {
              setFileCode(null)
              setShown(await startPairing(kind, name, licence.entry))
            })
          }
        />
        <Button
          label={t('Send as a file instead')}
          variant="outline"
          busy={busy}
          onPress={() =>
            void run(async () => {
              stopPairing()
              setShown(null)
              const file = await makePairingFile(kind, name, licence.entry)
              setFileCode(file.code)
              void queryClient.invalidateQueries({ queryKey: ['shop', 'phones'] })
            })
          }
        />
      </Card>

      {shown ? (
        <Card>
          <Title>{t('Scan this on the new phone')}</Title>
          {shown.address ? <QrCode value={shown.qr} label={t('QR code to add a phone')} /> : <Notice tone="warning" message={t('This phone is not on Wi-Fi. Use "Send as a file instead".')} />}
          <Muted>{t('On the new phone: Use on this phone only → Join a shop (staff phone) → Scan the owner’s phone. The code works once, for 10 minutes.')}</Muted>
        </Card>
      ) : null}

      {fileCode ? (
        <Card>
          <Title>{t('Phone file sent')}</Title>
          <CodeBox label={t('Code for the phone file')} code={fileCode} />
          <Muted>{t('On the new phone: Use on this phone only → Join a shop (staff phone) → Open a phone file, then type this code. Do not send the code with the file.')}</Muted>
        </Card>
      ) : null}
    </Screen>
  )
}

/** New products from staff phones: Approve (a normal code, sold everywhere) or Reject (stays off). */
export function NewProductsScreen() {
  const t = useT()
  const queryClient = useQueryClient()
  const waiting = useQuery({ queryKey: ['shop', 'products', 'waiting'], queryFn: () => api.getJson<WaitingProduct[]>('/api/v1/shop/products/waiting') })
  const phones = useQuery({ queryKey: ['shop', 'phones'], queryFn: listPhones })
  const [error, setError] = useState<string | null>(null)
  const decide = useMutation({
    mutationFn: ({ id, approve }: { id: string; approve: boolean }) => api.send('POST', `/api/v1/shop/products/${id}/${approve ? 'approve' : 'reject'}`),
    onSuccess: () => {
      setError(null)
      void queryClient.invalidateQueries()
    },
    onError: (e) => setError(t(messageOf(e))),
  })

  if (waiting.isLoading) return <Loading />
  const phoneName = (id: string | null) => phones.data?.find((p) => p.id === id)?.name ?? t('A staff phone')
  return (
    <Screen refreshing={waiting.isRefetching} onRefresh={() => void waiting.refetch()}>
      <ErrorBox message={error ?? (waiting.error ? t(messageOf(waiting.error)) : null)} />
      {(waiting.data ?? []).length === 0 ? <Empty icon="good" message={t('No new products are waiting.')} /> : null}
      {(waiting.data ?? []).map((p) => (
        <Card key={p.id}>
          <Title>{p.name}</Title>
          <Row label={t('Price')} value={formatMoney(p.sellingPrice)} />
          <Row label="GST" value={`${p.gstRate}%`} />
          <Row label={t('Added on')} value={`${phoneName(p.phoneId)}, ${formatDateTime(p.createdAt)}`} />
          <Muted>{t('Temporary code {sku}. Check the price and GST before you approve; you can change them after.', { sku: p.sku })}</Muted>
          <Button label={t('Approve')} busy={decide.isPending} onPress={() => decide.mutate({ id: p.id, approve: true })} />
          <Button label={t('Reject')} variant="outline" busy={decide.isPending} onPress={() => decide.mutate({ id: p.id, approve: false })} />
        </Card>
      ))}
    </Screen>
  )
}
