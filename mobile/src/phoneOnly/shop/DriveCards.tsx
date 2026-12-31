import { formatDate, formatDateTime } from '@ims/shared'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Alert } from 'react-native'
import { messageOf } from '../../errors'
import { useT } from '../../i18n'
import { Button, Card, Chips, ErrorBox, Field, ListItem, Muted, Notice, Row, Title } from '../../ui'
import { backupProblem, backupSummary, hasBackupPassword, type BackupFile } from './backup'
import {
  backUpToDriveNow,
  connectDrive,
  disconnectDrive,
  DRIVE_EVERY,
  DRIVE_KEEP_DAYS,
  driveStatus,
  listDriveBackups,
  onDriveChange,
  openDriveBackup,
  restoreDriveBackup,
  updateDriveSettings,
  type DriveBackupFile,
  type DriveEvery,
} from './driveBackup'

/** The automatic Google Drive backup on the Backup screen, and its restore on the set-up screen (ADR 0027). */

function everyLabel(every: DriveEvery, t: ReturnType<typeof useT>): string {
  if (every === 0) return t('Only when I tap')
  if (every === 60) return t('1 hour')
  return t('{n} min', { n: every })
}

export function DriveBackupCard({ userId }: { userId: string }) {
  const t = useT()
  const status = useQuery({
    queryKey: ['shop', 'drive'],
    queryFn: async () => ({ ...(await driveStatus()), hasPassword: await hasBackupPassword() }),
  })
  const refetch = status.refetch
  useEffect(() => onDriveChange(() => void refetch()), [refetch])
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const connect = useMutation({
    mutationFn: () => connectDrive(userId, password),
    onSettled: () => {
      setPassword('')
      setAgain('')
      void refetch()
    },
  })
  const now = useMutation({ mutationFn: backUpToDriveNow, onSettled: () => void refetch() })
  const change = useMutation({
    mutationFn: (value: Parameters<typeof updateDriveSettings>[1]) => updateDriveSettings(userId, value),
    onSettled: () => void refetch(),
  })
  const off = useMutation({ mutationFn: () => disconnectDrive(userId), onSettled: () => void refetch() })

  const data = status.data
  if (!data || !data.mainPhone) return null
  const { settings } = data

  if (!data.ready) {
    return (
      <Card>
        <Title>{t('Automatic backup to Google Drive')}</Title>
        <Muted>{t('Google Drive backup is not ready in this app version. Ask the app owner for the newest app.')}</Muted>
      </Card>
    )
  }

  if (!settings.on) {
    const first = !data.hasPassword
    return (
      <Card>
        <Title>{t('Automatic backup to Google Drive')}</Title>
        <Muted>{t('A locked copy of the whole shop goes to your own Google Drive by itself, a little after every change. If this phone is lost or the app is removed, restore it on the new phone.')}</Muted>
        <Field
          label={first ? t('Choose a backup password') : t('Backup password')}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          hint={first ? t('Not your sign-in password. Write it down: without it the backup cannot be opened.') : undefined}
        />
        {first && <Field label={t('Backup password again')} value={again} onChangeText={setAgain} secureTextEntry />}
        <ErrorBox message={connect.error ? t(messageOf(connect.error)) : null} />
        <Button
          label={t('Connect Google Drive')}
          busy={connect.isPending}
          disabled={!!backupProblem(password) || (first && password !== again)}
          onPress={() => connect.mutate()}
        />
      </Card>
    )
  }

  const disconnect = () =>
    Alert.alert(t('Stop the Google Drive backup?'), t('No more copies are made. The copies already in Google Drive stay there.'), [
      { text: t('Keep'), style: 'cancel' },
      { text: t('Stop'), style: 'destructive', onPress: () => off.mutate() },
    ])

  return (
    <Card>
      <Title>{t('Automatic backup to Google Drive')}</Title>
      <Row label={t('Google account')} value={settings.email || '-'} />
      <Row label={t('Last copy')} value={data.lastCopyAt ? formatDateTime(data.lastCopyAt) : t('Not yet')} />
      {data.lastError ? (
        <Notice tone="warning" message={t(data.lastError)} />
      ) : data.waiting ? (
        <Muted>{settings.every === 0 ? t('There are changes. Tap Back up now to send them.') : t('There are changes. They are sent with the next copy.')}</Muted>
      ) : (
        <Notice tone="success" message={t('Everything is in Google Drive.')} />
      )}
      <Chips
        label={t('Back up after a change')}
        options={DRIVE_EVERY.map((every) => ({ value: String(every), label: everyLabel(every, t) }))}
        value={String(settings.every)}
        onChange={(value) => change.mutate({ every: Number(value) as DriveEvery })}
      />
      <Chips
        label={t('Keep daily copies for')}
        options={DRIVE_KEEP_DAYS.map((days) => ({ value: String(days), label: t('{n} days', { n: days }) }))}
        value={String(settings.keepDays)}
        onChange={(value) => change.mutate({ keepDays: Number(value) })}
      />
      <Chips
        label={t('Use mobile data')}
        options={[
          { value: 'yes', label: t('Yes') },
          { value: 'wifi', label: t('Only on Wi-Fi') },
        ]}
        value={settings.wifiOnly ? 'wifi' : 'yes'}
        onChange={(value) => change.mutate({ wifiOnly: value === 'wifi' })}
      />
      <Muted>{t('While the app is closed, the phone decides when the copy runs (at most every 15 minutes, later with battery saver).')}</Muted>
      <ErrorBox message={change.error ? t(messageOf(change.error)) : off.error ? t(messageOf(off.error)) : null} />
      <Button label={t('Back up now')} busy={now.isPending} onPress={() => now.mutate()} />
      <Button label={t('Stop the Google Drive backup')} variant="outline" busy={off.isPending} onPress={disconnect} />
    </Card>
  )
}

/** On a new phone: sign in to Google, choose a daily copy, open it with the backup password and restore it. */
export function DriveRestoreCard({ allowed, onRestored }: { allowed: boolean; onRestored: () => Promise<void> }) {
  const t = useT()
  const [chosen, setChosen] = useState<DriveBackupFile | null>(null)
  const [password, setPassword] = useState('')
  const [opened, setOpened] = useState<BackupFile | null>(null)
  const list = useMutation({ mutationFn: listDriveBackups })
  const open = useMutation({ mutationFn: () => openDriveBackup(chosen!.id, password), onSuccess: setOpened })
  const restore = useMutation({
    mutationFn: async () => {
      await restoreDriveBackup(opened!, password)
      await onRestored()
    },
  })
  const summary = opened ? backupSummary(opened) : null

  const confirm = () =>
    Alert.alert(t('Replace everything on this phone?'), t('All products, bills, customers and users on this phone are replaced by the backup. Everybody signs in again with the passwords of the backup.'), [
      { text: t('Keep'), style: 'cancel' },
      { text: t('Restore'), style: 'destructive', onPress: () => restore.mutate() },
    ])

  const choose = (file: DriveBackupFile | null) => {
    setChosen(file)
    setOpened(null)
    setPassword('')
    open.reset()
  }

  return (
    <Card>
      <Title>{t('Restore from Google Drive')}</Title>
      {!allowed ? (
        <Muted>{t('The licence is stopped. Connect to the internet first: a restore needs an active licence.')}</Muted>
      ) : !list.data ? (
        <>
          <Muted>{t('Sign in with the Google account your shop was backed up to.')}</Muted>
          <ErrorBox message={list.error ? t(messageOf(list.error)) : null} />
          <Button label={t('Sign in to Google')} variant="outline" busy={list.isPending} onPress={() => list.mutate()} />
        </>
      ) : list.data.length === 0 ? (
        <>
          <Notice tone="warning" message={t('No shop backup was found in this Google account.')} />
          <Button label={t('Try again')} variant="outline" busy={list.isPending} onPress={() => list.mutate()} />
        </>
      ) : !chosen ? (
        <>
          <Muted>{t('Choose a copy. The newest is at the top.')}</Muted>
          {list.data.map((file) => (
            <ListItem key={file.id} title={file.shopName} subtitle={`${file.day ? formatDate(file.day) : ''} · ${t('saved {time}', { time: formatDateTime(file.savedAt) })}`} onPress={() => choose(file)} />
          ))}
        </>
      ) : !summary ? (
        <>
          <Row label={t('Shop')} value={chosen.shopName} />
          <Field label={t('Backup password')} value={password} onChangeText={setPassword} secureTextEntry />
          <ErrorBox message={open.error ? t(messageOf(open.error)) : null} />
          <Button label={t('Open the backup')} busy={open.isPending} disabled={!password} onPress={() => open.mutate()} />
          <Button label={t('Choose another copy')} variant="outline" onPress={() => choose(null)} />
        </>
      ) : (
        <>
          <Row label={t('Shop')} value={summary.shopName} />
          <Row label={t('Made on')} value={formatDateTime(summary.createdAt)} />
          <Row label={t('Products')} value={String(summary.products)} />
          <Row label={t('Bills')} value={String(summary.bills)} />
          <Row label={t('Customers')} value={String(summary.customers)} />
          <Row label={t('Users')} value={String(summary.users)} />
          <ErrorBox message={restore.error ? t(messageOf(restore.error)) : null} />
          <Button label={t('Restore this backup')} variant="danger" busy={restore.isPending} onPress={confirm} />
          <Button label={t('Choose another copy')} variant="outline" onPress={() => choose(null)} />
        </>
      )}
    </Card>
  )
}
