import { formatDateTime, formatMoney, whatsAppUrl } from '@ims/shared'
import { useNavigation } from '@react-navigation/native'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Linking, Pressable, StyleSheet, Switch, Text, View } from 'react-native'
import { useAuth, useMe } from '../authContext'
import type { RootScreenProps } from '../navigation'
import { fingerprintAvailable, fingerprintOn, hasPin, setFingerprint, setPin, validPin } from '../offline/lock'
import { useOnline } from '../offline/network'
import { recentRows, type OutboxRow } from '../offline/outbox'
import { syncNow, useSyncState } from '../offline/sync'
import { colors, font, radius, space } from '../theme'
import { Badge, Button, Card, Empty, ErrorBox, Field, ListItem, Muted, Notice, Row, Screen, Title } from '../ui'
import { useT } from '../i18n'

/** The small sign at the top of the tabs: offline, how much waits to be sent, and held work. Opens the Sync screen. */
export function SyncBadge() {
  const navigation = useNavigation()
  const online = useOnline()
  const sync = useSyncState()
  const { can } = useAuth()
  const { pending, conflict, refused } = sync.counts
  if (!can({ feature: 'MOBILE_APP' })) return null
  if (online && pending === 0 && conflict === 0 && refused === 0 && !sync.running) return null
  const label = !online ? `Offline${pending ? ` · ${pending}` : ''}` : sync.running ? 'Syncing…' : conflict + refused > 0 ? `${conflict + refused} to check` : `${pending} to send`
  const tone = !online || conflict + refused > 0 ? styles.warning : styles.info
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Sync: ${label}`} onPress={() => navigation.navigate('Sync')} style={[styles.badge, tone]}>
      <Text style={styles.badgeText}>{label}</Text>
    </Pressable>
  )
}

const statusLabel: Record<OutboxRow['status'], { label: string; tone: 'neutral' | 'success' | 'warning' | 'danger' }> = {
  pending: { label: 'Waiting to send', tone: 'neutral' },
  applied: { label: 'Sent', tone: 'success' },
  duplicate: { label: 'Sent', tone: 'success' },
  conflict: { label: 'Manager to check', tone: 'warning' },
  rejected: { label: 'Not accepted', tone: 'danger' },
  resolved: { label: 'Decided', tone: 'neutral' },
}

function rowStatus(row: OutboxRow) {
  if (row.status === 'resolved') {
    return row.result?.problem?.resolution === 'accepted' ? { label: 'Accepted by manager', tone: 'success' as const } : { label: 'Refused by manager', tone: 'danger' as const }
  }
  return statusLabel[row.status]
}

/** Offline billing on this phone: what waits to be sent, what the server said, and the PIN for opening offline. */
export function SyncScreen() {
  const me = useMe()
  const online = useOnline()
  const sync = useSyncState()
  const { can } = useAuth()
  const tenantId = me.tenant?.id ?? ''
  const rows = useQuery({ queryKey: ['offline', 'outbox', tenantId, sync.counts, sync.lastSyncAt], queryFn: () => recentRows(tenantId, 100), enabled: !!tenantId })
  const offlineAllowed = can({ feature: 'OFFLINE_BILLING', permission: 'sales.offline.create' })

  return (
    <Screen refreshing={sync.running} onRefresh={() => void syncNow({ force: true })}>
      <Card>
        <Title>Offline billing</Title>
        <Row label="Internet" value={online ? 'Connected' : 'Not connected'} />
        {sync.device && <Row label="This phone's bill series" value={sync.device.revoked ? `${sync.device.seriesCode} (switched off)` : sync.device.seriesCode} />}
        <Row label="Products saved on the phone" value={String(sync.products)} />
        <Row label="Last download" value={sync.lastSyncAt ? formatDateTime(sync.lastSyncAt) : 'Not yet'} />
        <Row label="Waiting to send" value={String(sync.counts.pending)} strong />
        {sync.counts.otherUsers > 0 && <Muted>{`${sync.counts.otherUsers} made by another user wait until that user signs in on this phone.`}</Muted>}
        {!offlineAllowed && <Notice tone="warning" message="Offline billing is not switched on for you or your business. Ask your Owner." />}
        {sync.device?.revoked && <Notice tone="warning" message="Your Owner switched this phone off for offline billing. Bills need the internet." />}
        {offlineAllowed && !sync.offlineReady && !sync.device?.revoked && <Muted>Connect to the internet once: the products and customers are saved, then bills can be made offline.</Muted>}
        <ErrorBox message={sync.lastError} />
        <Button label={sync.running ? 'Syncing…' : 'Sync now'} busy={sync.running} disabled={!online} onPress={() => void syncNow({ force: true })} />
      </Card>

      {offlineAllowed && <PinCard userId={me.user.id} />}

      <Card>
        <Title>Made on this phone</Title>
        {!rows.data || rows.data.length === 0 ? (
          <Empty message="Nothing made offline yet." />
        ) : (
          rows.data.map((row) => <OutboxItem key={row.id} row={row} />)
        )}
      </Card>
    </Screen>
  )
}

function OutboxItem({ row }: { row: OutboxRow }) {
  const status = rowStatus(row)
  const problem = row.result?.problem
  const outcome = row.result?.outcome
  const subtitle = [
    formatDateTime(row.createdAt),
    row.amount !== null ? formatMoney(row.amount) : null,
    outcome?.number && outcome.number !== row.number ? `saved as ${outcome.number}` : null,
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <View style={styles.item}>
      <ListItem title={row.summary} subtitle={subtitle} right={<Badge label={status.label} tone={status.tone} />} />
      {problem?.message ? <Muted>{problem.message}</Muted> : null}
      {problem?.resolutionNotes ? <Muted>{`Manager's note: ${problem.resolutionNotes}`}</Muted> : null}
      {outcome?.warnings.map((w) => <Muted key={w}>{w}</Muted>)}
      {row.status === 'pending' && row.lastError ? <Muted>{`Last try: ${row.lastError}`}</Muted> : null}
    </View>
  )
}

/** Sets the PIN that opens the app without internet, and the fingerprint option. */
function PinCard({ userId }: { userId: string }) {
  const queryClient = useQueryClient()
  const state = useQuery({
    queryKey: ['offline', 'pin', userId],
    queryFn: async () => ({ pin: await hasPin(userId), canFingerprint: await fingerprintAvailable(), fingerprint: await fingerprintOn() }),
  })
  const [editing, setEditing] = useState(false)
  const [pin, setPinText] = useState('')
  const [again, setAgain] = useState('')
  const [error, setError] = useState<string | null>(null)
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['offline', 'pin', userId] })

  async function save() {
    if (!validPin(pin)) return setError('Use 4 to 6 digits.')
    if (pin !== again) return setError('The two PINs are not the same.')
    await setPin(pin, userId)
    setEditing(false)
    setPinText('')
    setAgain('')
    setError(null)
    refresh()
  }

  const data = state.data
  return (
    <Card>
      <Title>Open the app without internet</Title>
      <Muted>With a PIN, the app opens without internet for a few days after your last online sign-in. 5 wrong PINs sign you out.</Muted>
      {editing || !data?.pin ? (
        <>
          <Field label="New PIN (4 to 6 digits)" value={pin} onChangeText={(t) => setPinText(t.replace(/\D/g, ''))} keyboardType="number-pad" secureTextEntry maxLength={6} />
          <Field label="Type the PIN again" value={again} onChangeText={(t) => setAgain(t.replace(/\D/g, ''))} keyboardType="number-pad" secureTextEntry maxLength={6} />
          <ErrorBox message={error} />
          <Button label="Save PIN" onPress={() => void save()} disabled={pin.length < 4} />
          {data?.pin && <Button label="Keep the old PIN" variant="outline" onPress={() => setEditing(false)} />}
        </>
      ) : (
        <>
          <Notice tone="success" message="A PIN is set." />
          <Button label="Change PIN" variant="outline" onPress={() => setEditing(true)} />
          {data.canFingerprint && (
            <View style={styles.switchRow}>
              <Text style={styles.switchLabel}>Open with fingerprint or face</Text>
              <Switch value={data.fingerprint} onValueChange={(on) => void setFingerprint(on).then(refresh)} />
            </View>
          )}
        </>
      )}
    </Card>
  )
}

/** After a bill saved on the phone: its number, the change to give, and sending it to the customer. */
export function OfflineBillScreen({ route, navigation }: RootScreenProps<'OfflineBill'>) {
  const t = useT()
  const me = useMe()
  const { number, total, change, customerName, customerPhone } = route.params
  const shop = me.tenant?.displayName ?? ''
  const text = `${shop}\nBill ${number}\nTotal ${formatMoney(total)}\nThank you${customerName ? `, ${customerName}` : ''}!`
  return (
    <Screen>
      <Card>
        <Text style={styles.big}>{t('Saved on this phone')}</Text>
        <Row label={t('Bill number')} value={number} strong />
        <Row label={t('Total')} value={formatMoney(total)} strong />
        {change ? <Text style={styles.change}>{t('Give back {amount}', { amount: formatMoney(change) })}</Text> : null}
        <Notice tone="info" message={t('There is no internet now. The bill is sent to the server by itself when the internet is back. See More → Sync.')} />
      </Card>
      <Button
        label={t('Send on WhatsApp')}
        variant="outline"
        onPress={() => void Linking.openURL(whatsAppUrl(customerPhone ?? null, text))}
      />
      <Button label={t('New bill')} onPress={() => navigation.navigate('Tabs', { screen: 'Bill' })} />
    </Screen>
  )
}

const styles = StyleSheet.create({
  badge: { marginRight: space.md, paddingHorizontal: space.sm, paddingVertical: 4, borderRadius: radius.sm },
  info: { backgroundColor: colors.primarySoft },
  warning: { backgroundColor: colors.warningSoft },
  badgeText: { fontSize: font.small, fontWeight: '700', color: colors.text },
  item: { gap: 2, paddingBottom: space.sm },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  switchLabel: { fontSize: font.body, color: colors.text },
  big: { fontSize: font.big, fontWeight: '700', color: colors.success },
  change: { fontSize: font.title, fontWeight: '700', color: colors.success },
})
