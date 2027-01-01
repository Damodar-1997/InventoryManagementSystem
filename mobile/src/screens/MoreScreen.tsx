import { useNavigation } from '@react-navigation/native'
import { useState } from 'react'
import { Alert, Text } from 'react-native'
import { useAuth, useMe, useOfflineSession } from '../authContext'
import { apiBaseUrl } from '../config'
import { useCopied } from '../copy'
import { chooseLanguage, useLanguage, useT } from '../i18n'
import { Icon } from '../icons'
import { lookSummary } from '../lookNames'
import { DarkModeRow, LanguageRow, MoreHeader, MoreRow, MoreSection, QuickTiles } from '../MoreKit'
import { useSyncState } from '../offline/sync'
import { SwitchRow } from '../phoneOnly/appSwitch'
import { saveMyPhoto } from '../pictures'
import { Avatar, PhotoSheet } from '../ProfilePhoto'
import { colors, font, look, sheet, space, useLookVersion } from '../theme'
import { Muted, Screen } from '../ui'


/** Server mode: the signed-in person and business, what is used most, the app's own settings, and signing out. */
export function MoreScreen() {
  const t = useT()
  const me = useMe()
  const { can, signOut, reloadContext } = useAuth()
  const navigation = useNavigation()
  const language = useLanguage()
  const sync = useSyncState()
  const offline = useOfflineSession()
  const { copied, copy } = useCopied()
  const [photoOpen, setPhotoOpen] = useState(false)
  const [photoBusy, setPhotoBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  useLookVersion()
  const waiting = sync.counts.pending
  const mobile = can({ feature: 'MOBILE_APP' })

  return (
    <Screen>
      <MoreHeader
        avatar={<Avatar userId={me.user.id} photoId={me.user.photoId} name={me.user.fullName} size={56} self />}
        name={me.user.fullName}
        detail={[me.user.userName, me.tenant?.displayName].filter(Boolean).join(' · ')}
        badge={photoBusy ? { label: t('Saving…'), tone: 'neutral' } : offline ? { label: t('Offline'), tone: 'warning' } : null}
        // A new picture needs the internet; with the PIN (no internet) the picture is only shown.
        onAvatarPress={offline ? undefined : () => setPhotoOpen(true)}
      />

      <QuickTiles
        tiles={[
          can({ feature: 'SALES', permission: 'sales.view' }) && { key: 'bills', icon: 'bills', label: t('Recent bills'), onPress: () => navigation.navigate('Invoices') },
          can({ feature: 'PRODUCTS', permission: 'products.view' }) && { key: 'categories', icon: 'categories', label: t('Categories'), onPress: () => navigation.navigate('Categories') },
          mobile && {
            key: 'sync',
            icon: 'refresh',
            label: t('Sync'),
            detail: waiting > 0 ? t('{n} waiting', { n: waiting }) : sync.counts.conflict > 0 ? t('{n} to check', { n: sync.counts.conflict }) : null,
            attention: waiting > 0 || sync.counts.conflict > 0,
            onPress: () => navigation.navigate('Sync'),
          },
        ]}
      />

      {me.user.isPlatformAdmin ? (
        <MoreSection title={t('App owner')}>
          <MoreRow icon="plans" title={t('Plans')} subtitle={t('Which features each plan gives')} onPress={() => navigation.navigate('Plans')} />
          <MoreRow icon="server" title={t('System')} subtitle={t('Server, database and messages')} onPress={() => navigation.navigate('System')} />
        </MoreSection>
      ) : null}

      <MoreSection title={t('App')}>
        <LanguageRow value={language} onChange={(value) => void chooseLanguage(value, true)} />
        <DarkModeRow />
        <MoreRow icon="palette" title={t('Style and colours')} subtitle={lookSummary(t, look)} onPress={() => navigation.navigate('Look')} />
        {mobile ? <MoreRow icon="lock" title={t('Sync and offline billing')} subtitle={t('Bills made without internet, and your PIN')} onPress={() => navigation.navigate('Sync')} /> : null}
        <SwitchRow />
      </MoreSection>

      <MoreSection title={t('My account')}>
        {me.tenant?.code ? (
          <MoreRow
            icon="shop"
            title={t('Business code')}
            subtitle={me.tenant.code}
            right={copied ? <Text style={styles.copied}>{t('Copied')}</Text> : <Icon name="copy" size={18} color={colors.primary} />}
            onPress={() => void copy(me.tenant!.code)}
          />
        ) : null}
        <MoreRow
          icon="refresh"
          title={t('Refresh my access')}
          subtitle={offline ? t('Checked again when the internet is back.') : null}
          busy={refreshing}
          right={null}
          onPress={async () => {
            setRefreshing(true)
            await reloadContext()
            setRefreshing(false)
          }}
        />
      </MoreSection>

      <MoreSection>
        <MoreRow
          icon="signOut"
          title={t('Sign out')}
          danger
          onPress={() =>
            Alert.alert(
              t('Sign out?'),
              waiting > 0
                ? t('{n} bills made offline are not sent yet. They stay on this phone and are sent when you sign in again. You will need your password and the internet.', { n: waiting })
                : t('You will need your password to sign in again.'),
              [
                { text: t('Stay'), style: 'cancel' },
                { text: t('Sign out'), style: 'destructive', onPress: () => void signOut() },
              ],
            )
          }
        />
      </MoreSection>

      <Muted>
        {me.user.isPlatformAdmin ? t('The business profile, logo changes and the audit log are on the website.') : t('Reports, settings and users are on the web app.')}
        {'  '}
        {t('Server: {url}', { url: apiBaseUrl })}
      </Muted>

      <PhotoSheet
        visible={photoOpen}
        hasPhoto={!!me.user.photoId}
        onClose={() => setPhotoOpen(false)}
        onBusy={setPhotoBusy}
        save={async (uri) => {
          await saveMyPhoto(uri)
          await reloadContext()
        }}
      />
    </Screen>
  )
}

const styles = sheet(() => ({
  copied: { fontSize: font.small, fontWeight: '700', color: colors.success, marginLeft: space.xs },
}))
