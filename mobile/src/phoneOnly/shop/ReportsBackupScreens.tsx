import { formatDate, formatDateTime, formatMoney } from '@ims/shared'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Alert } from 'react-native'
import { BentoGrid, BentoTile } from '../../Bento'
import { messageOf } from '../../errors'
import { look } from '../../theme'
import { useT } from '../../i18n'
import { api } from '../../session'
import { Button, Card, ErrorBox, Field, ListItem, Loading, Muted, Notice, Row, Screen, Segmented, Title } from '../../ui'
import { backupProblem, backupSummary, changeBackupPassword, hasBackupPassword, isOwner, lastBackupAt, makeBackup, openBackup, pickBackupFile, restoreBackup, type PickedBackup } from './backup'
import { DriveBackupCard } from './DriveCards'
import type { ShopReport } from './engine/reports'
import { localDate } from './engine/support'
import { useLicence } from './licenceContext'
import { useShopSession } from './sessionContext'

/** The shop's reports for a period, and its backup and restore. */

type Period = 'today' | 'week' | 'month' | 'last'

function periodOf(period: Period): { from: string; to: string } {
  const now = new Date()
  const today = localDate(now)
  if (period === 'today') return { from: today, to: today }
  if (period === 'week') {
    const monday = new Date(now)
    monday.setDate(now.getDate() - ((now.getDay() + 6) % 7))
    return { from: localDate(monday), to: today }
  }
  if (period === 'month') return { from: `${today.slice(0, 8)}01`, to: today }
  const first = new Date(now.getFullYear(), now.getMonth() - 1, 1)
  const last = new Date(now.getFullYear(), now.getMonth(), 0)
  return { from: localDate(first), to: localDate(last) }
}

export function ShopReportsScreen() {
  const t = useT()
  const [period, setPeriod] = useState<Period>('month')
  const range = periodOf(period)
  const report = useQuery({
    queryKey: ['shop', 'reports', range.from, range.to],
    queryFn: () => api.getJson<ShopReport>(`/api/v1/shop/reports?${new URLSearchParams(range)}`),
  })
  const r = report.data

  return (
    <Screen refreshing={report.isRefetching} onRefresh={() => void report.refetch()}>
      <Segmented
        options={[
          { value: 'today', label: t('Today') },
          { value: 'week', label: t('This week') },
          { value: 'month', label: t('This month') },
          { value: 'last', label: t('Last month') },
        ]}
        value={period}
        onChange={setPeriod}
      />
      <Muted>
        {formatDate(range.from)} – {formatDate(range.to)}
      </Muted>
      <ErrorBox message={report.error ? messageOf(report.error) : null} />
      {report.isPending && <Loading kind="lines" />}
      {/* Bento: the key figures first, as tiles; the full cards follow. */}
      {look.style === 'bento' && r?.sales && (
        <BentoGrid>
          <BentoTile wide main label={t('Total sales')} value={formatMoney(r.sales.total)} detail={t(r.sales.bills === 1 ? '{n} bill' : '{n} bills', { n: r.sales.bills })} />
          {r.profit && (
            <BentoTile label={t('Gross profit')} value={formatMoney(r.profit.profit)} detail={r.profit.margin !== null ? t('{n}% margin', { n: r.profit.margin.toFixed(1) }) : undefined} />
          )}
          {r.received && r.received.length > 0 && <BentoTile label={t('Money received')} value={formatMoney(r.received.reduce((sum, m) => sum + m.amount, 0))} />}
          {r.stockValue !== null && <BentoTile label={t('Stock value')} value={formatMoney(r.stockValue)} />}
          {r.dues && <BentoTile label={t('Customers who owe money')} value={String(r.dues.length)} />}
        </BentoGrid>
      )}
      {r?.sales && (
        <Card>
          <Title>{t('Sales')}</Title>
          <Row label={t('Bills')} value={String(r.sales.bills)} />
          <Row label={t('Total sales')} value={formatMoney(r.sales.total)} strong />
          <Row label={t('Before GST')} value={formatMoney(r.sales.taxable)} />
          {r.sales.cgst + r.sales.sgst > 0 && <Row label="CGST + SGST" value={formatMoney(r.sales.cgst + r.sales.sgst)} />}
          {r.sales.igst > 0 && <Row label="IGST" value={formatMoney(r.sales.igst)} />}
          {r.sales.discount > 0 && <Row label={t('Discounts given')} value={formatMoney(r.sales.discount)} />}
          {r.sales.cancelled > 0 && <Row label={t('Cancelled bills')} value={String(r.sales.cancelled)} />}
        </Card>
      )}
      {r?.profit && (
        <Card>
          <Title>{t('Profit')}</Title>
          <Row label={t('Sales before GST')} value={formatMoney(r.profit.taxable)} />
          <Row label={t('Cost of goods sold')} value={formatMoney(r.profit.cost)} />
          <Row label={t('Gross profit')} value={formatMoney(r.profit.profit)} strong />
          {r.profit.margin !== null && <Row label={t('Margin')} value={`${r.profit.margin.toFixed(1)}%`} />}
        </Card>
      )}
      {r?.received && r.received.length > 0 && (
        <Card>
          <Title>{t('Money received')}</Title>
          {r.received.map((m) => (
            <Row key={m.method} label={t(m.method)} value={formatMoney(m.amount)} />
          ))}
          <Muted>{t('Refunds paid back are taken off.')}</Muted>
        </Card>
      )}
      {r?.gst && r.gst.length > 0 && (
        <Card>
          <Title>{t('GST by rate')}</Title>
          {r.gst.map((g) => (
            <ListItem key={g.rate} title={`${g.rate}%`} subtitle={`${t('Taxable')} ${formatMoney(g.taxable)}`} right={formatMoney(g.cgst + g.sgst + g.igst)} />
          ))}
        </Card>
      )}
      {r?.topProducts && r.topProducts.length > 0 && (
        <Card>
          <Title>{t('Best sellers')}</Title>
          {r.topProducts.map((p) => (
            <ListItem key={p.name} title={p.name} subtitle={t('{qty} {unit} sold', { qty: p.quantity, unit: p.unitCode })} right={formatMoney(p.amount)} />
          ))}
        </Card>
      )}
      {r && (r.lowStock || r.stockValue !== null) && (
        <Card>
          <Title>{t('Stock now')}</Title>
          {r.stockValue !== null && <Row label={t('Stock value')} value={formatMoney(r.stockValue)} />}
          {r.lowStock?.length === 0 && <Muted>{t('No product is low or out of stock.')}</Muted>}
          {r.lowStock?.map((a) => (
            <ListItem key={a.productId} title={a.name} subtitle={`${a.available} ${a.unitCode}${a.minStock !== null ? ` · ${t('minimum {n}', { n: a.minStock })}` : ''}`} right={a.level === 'out' ? t('Out') : t('Low')} />
          ))}
        </Card>
      )}
      {r?.dues && (
        <Card>
          <Title>{t('Customers who owe money')}</Title>
          {r.dues.length === 0 && <Muted>{t('Nobody owes money.')}</Muted>}
          {r.dues.map((d) => (
            <ListItem key={d.customerId} title={d.name} subtitle={d.phone} right={formatMoney(d.balance)} />
          ))}
        </Card>
      )}
    </Screen>
  )
}

// ---- Backup ----

export function ShopBackupScreen() {
  const t = useT()
  const session = useShopSession()
  const licence = useLicence()
  const userId = session.user?.id ?? ''
  const info = useQuery({
    queryKey: ['shop', 'backup', userId],
    queryFn: async () => ({ owner: await isOwner(userId), hasPassword: await hasBackupPassword(), last: await lastBackupAt() }),
  })
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const make = useMutation({
    mutationFn: () => makeBackup(userId, password),
    onSuccess: () => {
      setPassword('')
      setAgain('')
      void info.refetch()
    },
  })

  if (info.isPending) return <Loading />
  if (!info.data?.owner) {
    return (
      <Screen>
        <Notice message={t('Only the shop owner can make or restore a backup.')} />
      </Screen>
    )
  }
  const first = !info.data.hasPassword
  const problem = backupProblem(password)

  return (
    <Screen>
      <DriveBackupCard userId={userId} />
      <Card>
        <Title>{t('Make a backup')}</Title>
        <Muted>{t('Everything of this shop is kept only on this phone. A backup is one file with all of it, locked with the backup password. Save it somewhere safe: Google Drive, or send it to yourself.')}</Muted>
        <Row label={t('Last backup')} value={info.data.last ? formatDateTime(info.data.last) : t('Never')} />
        <Field
          label={first ? t('Choose a backup password') : t('Backup password')}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          hint={first ? t('Not your sign-in password. Write it down: without it the backup cannot be opened.') : undefined}
        />
        {first && <Field label={t('Backup password again')} value={again} onChangeText={setAgain} secureTextEntry />}
        <ErrorBox message={make.error ? t(messageOf(make.error)) : null} />
        {make.data && <Notice tone="success" message={make.data.shared ? t('Backup made: {file}', { file: make.data.fileName }) : t('Backup made, but this phone cannot share files.')} />}
        <Button label={t('Make backup and share it')} busy={make.isPending} disabled={!!problem || (first && password !== again)} onPress={() => make.mutate()} />
      </Card>
      {!first && <ChangeBackupPassword userId={userId} />}
      <RestoreCard
        allowed={!licence.state.stopped}
        onRestored={async () => {
          await session.reload()
        }}
      />
    </Screen>
  )
}

function ChangeBackupPassword({ userId }: { userId: string }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const change = useMutation({ mutationFn: () => changeBackupPassword(userId, current, next) })
  if (!open) return <Button label={t('Change the backup password')} variant="outline" onPress={() => setOpen(true)} />
  return (
    <Card>
      <Field label={t('Current backup password')} value={current} onChangeText={setCurrent} secureTextEntry />
      <Field label={t('New backup password')} value={next} onChangeText={setNext} secureTextEntry />
      <Muted>{t('Old backup files keep the password they were made with.')}</Muted>
      <ErrorBox message={change.error ? t(messageOf(change.error)) : null} />
      {change.isSuccess && <Notice tone="success" message={t('Saved.')} />}
      <Button label={t('Change the backup password')} busy={change.isPending} disabled={!!backupProblem(next)} onPress={() => change.mutate()} />
    </Card>
  )
}

/**
 * Restore: replaces everything on this phone with a backup. Used on a new phone (from the set-up screen) or to go back
 * to a backup. Needs an active licence.
 */
export function RestoreCard({ allowed, onRestored }: { allowed: boolean; onRestored: () => Promise<void> }) {
  const t = useT()
  const [file, setFile] = useState<PickedBackup | null>(null)
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const opened = useMutation({ mutationFn: () => openBackup(file!.text, password) })
  const summary = opened.data ? backupSummary(opened.data) : null

  const choose = async () => {
    setError(null)
    opened.reset()
    try {
      setFile(await pickBackupFile())
    } catch (e) {
      setError(messageOf(e))
    }
  }

  const restore = () =>
    Alert.alert(t('Replace everything on this phone?'), t('All products, bills, customers and users on this phone are replaced by the backup. Everybody signs in again with the passwords of the backup.'), [
      { text: t('Keep'), style: 'cancel' },
      {
        text: t('Restore'),
        style: 'destructive',
        onPress: async () => {
          setBusy(true)
          setError(null)
          try {
            await restoreBackup(opened.data!)
            await onRestored()
          } catch (e) {
            setError(messageOf(e))
          } finally {
            setBusy(false)
          }
        },
      },
    ])

  return (
    <Card>
      <Title>{t('Restore a backup')}</Title>
      {!allowed ? (
        <Muted>{t('The licence is stopped. Connect to the internet first: a restore needs an active licence.')}</Muted>
      ) : (
        <>
          <Button label={file ? t('Choose another file') : t('Choose the backup file')} variant="outline" onPress={() => void choose()} />
          {file && <Muted>{file.name}</Muted>}
          {file && !summary && (
            <>
              <Field label={t('Backup password')} value={password} onChangeText={setPassword} secureTextEntry />
              <Button label={t('Open the backup')} busy={opened.isPending} disabled={!password} onPress={() => opened.mutate()} />
            </>
          )}
          {summary && (
            <>
              <Row label={t('Shop')} value={summary.shopName} />
              <Row label={t('Made on')} value={formatDateTime(summary.createdAt)} />
              <Row label={t('Products')} value={String(summary.products)} />
              <Row label={t('Bills')} value={String(summary.bills)} />
              <Row label={t('Customers')} value={String(summary.customers)} />
              <Row label={t('Users')} value={String(summary.users)} />
              <Button label={t('Restore this backup')} variant="danger" busy={busy} onPress={restore} />
            </>
          )}
          <ErrorBox message={error ? t(error) : opened.error ? t(messageOf(opened.error)) : null} />
        </>
      )}
    </Card>
  )
}
