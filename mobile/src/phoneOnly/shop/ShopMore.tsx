import { useNavigation } from '@react-navigation/native'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useLanguage, useT } from '../../i18n'
import { DarkModeRow, LanguageRow, MoreHeader, MoreRow, MoreSection, QuickTiles } from '../../MoreKit'
import { Avatar, PhotoSheet } from '../../ProfilePhoto'
import { look, useLookVersion } from '../../theme'
import { Screen } from '../../ui'
import { SwitchRow } from '../appSwitch'
import { TestOnlyShopCard } from '../testOnly'
import { setUserPhoto } from './admin'
import { BACKUP_REMINDER_DAYS, isOwner, lastBackupAt } from './backup'
import { driveStatus } from './driveBackup'
import { OwnerEmailCard } from './EmailCards'
import { emailCodesReady, maskEmail, ownerEmail } from './emailCode'
import { useLicence } from './licenceContext'
import { useShopSession } from './sessionContext'
import { lookSummary } from '../../lookNames'
import { useWaitingCount } from './waitingCount'


/**
 * The phone-only shop's More tab: a small header (tap the picture to change it), quick tiles, and short rows in groups.
 * Only what this person may use on this phone is shown: people, products and settings are changed on the owner's
 * phone (design 11 §6).
 */
export function ShopMoreScreen() {
  const t = useT()
  const session = useShopSession()
  const licence = useLicence()
  const language = useLanguage()
  const navigation = useNavigation()
  const waitingProducts = useWaitingCount()
  const [photoOpen, setPhotoOpen] = useState(false)
  const [photoBusy, setPhotoBusy] = useState(false)
  const [leaving, setLeaving] = useState(false)
  useLookVersion()
  const { can, place } = session
  const main = place === 'main'
  const userId = session.user?.id ?? ''
  const stopped = licence.state.stopped
  const morePhones = !!licence.entry?.features.some((f) => f === 'PHONE_LIVE' || f === 'PHONE_SYNC')
  const canExport = can({ permission: 'shop.package.export' })
  const canImport = can({ permission: 'shop.package.import' })

  // The last copy of the shop: a backup file or the Google Drive copy, whichever is newer.
  const backup = useQuery({
    queryKey: ['shop', 'backup', 'more', userId],
    queryFn: async () => {
      const file = await lastBackupAt()
      const drive = (await driveStatus().catch(() => null))?.lastCopyAt ?? null
      const last = [file, drive].filter((d): d is string => !!d).sort().pop() ?? null
      return { days: last ? Math.floor((Date.now() - Date.parse(last)) / 86_400_000) : null }
    },
    enabled: main,
    staleTime: 60_000,
  })
  const email = useQuery({
    queryKey: ['shop', 'ownerEmail', userId],
    queryFn: async () => ({ owner: await isOwner(userId), saved: await ownerEmail() }),
    enabled: main && !!userId && emailCodesReady(),
  })

  const days = backup.data?.days ?? null
  const backupDetail = days === null ? t('Not yet') : days <= 0 ? t('Today') : days === 1 ? t('Yesterday') : t('{n} days ago', { n: days })

  return (
    <Screen>
      {session.user && session.context ? (
        <MoreHeader
          avatar={<Avatar userId={session.user.id} photoId={session.context.user.photoId} name={session.user.fullName} size={56} />}
          name={session.user.fullName}
          detail={[session.business?.displayName, main ? null : place === 'live' ? t('Staff phone, live over Wi-Fi') : t('Staff phone, syncs later')].filter(Boolean).join(' · ')}
          badge={photoBusy ? { label: t('Saving…'), tone: 'neutral' } : stopped ? { label: t('Stopped'), tone: 'danger' } : { label: t('Active'), tone: 'success' }}
          // People are changed on the owner's phone, so the picture too; a staff phone gets it by sync.
          onAvatarPress={main ? () => setPhotoOpen(true) : undefined}
        />
      ) : null}

      <QuickTiles
        tiles={[
          can({ feature: 'SALES', permission: 'sales.view' }) && { key: 'bills', icon: 'bills', label: t('Recent bills'), onPress: () => navigation.navigate('Invoices') },
          can({ permission: 'reports.view' }) && { key: 'reports', icon: 'reports', label: t('Reports'), onPress: () => navigation.navigate('ShopReports') },
          main && {
            key: 'backup',
            icon: 'backup',
            label: t('Backup'),
            detail: backup.data ? backupDetail : null,
            attention: !!backup.data && (days === null || days >= BACKUP_REMINDER_DAYS),
            onPress: () => navigation.navigate('ShopBackup'),
          },
          place === 'sync' && { key: 'sync', icon: 'refresh', label: t('Sync'), onPress: () => navigation.navigate('ShopSync') },
        ]}
      />

      {main ? (
        <MoreSection title={t('Shop')}>
          {can({ permission: 'users.view' }) ? <MoreRow icon="customers" title={t('Users and roles')} subtitle={t('Who can sign in, and what they may do')} onPress={() => navigation.navigate('ShopUsers')} /> : null}
          {can({ permission: 'settings.view' }) ? <MoreRow icon="shop" title={t('Shop settings')} subtitle={t('Shop details, GST, billing and stock')} onPress={() => navigation.navigate('ShopSettings')} /> : null}
          {can({ feature: 'PRODUCTS', permission: 'products.view' }) ? <MoreRow icon="categories" title={t('Categories')} subtitle={t('Groups of products, the tabs of the billing screen')} onPress={() => navigation.navigate('Categories')} /> : null}
          {morePhones && can({ permission: 'users.view' }) ? (
            <MoreRow
              icon="phone"
              title={t('Phones')}
              subtitle={t('Staff phones, syncing, new products to approve')}
              badge={waitingProducts > 0 ? { label: t('{n} new', { n: waitingProducts }), tone: 'warning' } : null}
              onPress={() => navigation.navigate('ShopPhones')}
            />
          ) : null}
          {canExport || canImport ? (
            <MoreRow
              icon="package"
              title={canExport ? (canImport ? t('Export or import package') : t('Export package')) : t('Import package')}
              subtitle={t('The whole shop in one .zip file, for this phone or a new one')}
              onPress={() => navigation.navigate('ShopPackage')}
            />
          ) : null}
        </MoreSection>
      ) : null}

      {place === 'sync' ? (
        <MoreSection title={t('Shop')}>
          <MoreRow icon="refresh" title={t('Sync with owner’s phone')} subtitle={t('Send your bills, get the new prices and stock')} onPress={() => navigation.navigate('ShopSync')} />
        </MoreSection>
      ) : null}

      <MoreSection title={t('My account')}>
        <MoreRow icon="lock" title={t('Change password')} onPress={() => navigation.navigate('ShopChangePassword')} />
        {email.data?.owner ? (
          <MoreRow
            icon="mail"
            title={t('E-mail for forgot password')}
            subtitle={email.data.saved ? maskEmail(email.data.saved.email) : t('Not set')}
            badge={email.data.saved ? null : { label: t('Add'), tone: 'warning' }}
            onPress={() => navigation.navigate('ShopEmail')}
          />
        ) : null}
      </MoreSection>

      <MoreSection title={t('App')}>
        <LanguageRow value={language} onChange={(value) => void session.chooseLanguage(value)} />
        <DarkModeRow />
        <MoreRow icon="palette" title={t('Style and colours')} subtitle={lookSummary(t, look)} onPress={() => navigation.navigate('Look')} />
        <SwitchRow leave={session.signOut} />
        <MoreRow
          icon="licence"
          title={t('Licence')}
          badge={stopped ? { label: t('Stopped'), tone: 'danger' } : null}
          subtitle={stopped ? null : t('Active')}
          onPress={() => navigation.navigate('ShopLicence')}
        />
      </MoreSection>

      <MoreSection>
        <MoreRow
          icon="signOut"
          title={t('Sign out')}
          danger
          busy={leaving}
          onPress={async () => {
            setLeaving(true)
            await session.signOut()
          }}
        />
      </MoreSection>

      <TestOnlyShopCard />

      {main && session.context ? (
        <PhotoSheet
          visible={photoOpen}
          hasPhoto={!!session.context.user.photoId}
          onClose={() => setPhotoOpen(false)}
          onBusy={setPhotoBusy}
          save={async (uri) => {
            await setUserPhoto(session.context!, userId, uri)
            await session.reload()
          }}
        />
      ) : null}
    </Screen>
  )
}

/** The owner's e-mail for Forgot password, on its own page (from More). */
export function ShopEmailScreen() {
  const session = useShopSession()
  return <Screen>{session.user ? <OwnerEmailCard userId={session.user.id} /> : null}</Screen>
}
