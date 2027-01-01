import { useNavigation } from '@react-navigation/native'
import { useState } from 'react'
import { Alert } from 'react-native'
import { useAuth, useMe, useOfflineSession } from '../authContext'
import { apiBaseUrl } from '../config'
import { useSyncState } from '../offline/sync'
import { Button, Card, CopyRow, ListItem, Muted, Row, Screen, Title } from '../ui'
import { useT } from '../i18n'
import { LanguageChooser } from '../LanguageChooser'
import { LookSettings } from '../LookSettings'
import { SwitchCard } from '../phoneOnly/appSwitch'
import { saveMyPhoto } from '../pictures'
import { Avatar, PhotoPicker } from '../ProfilePhoto'

/** The signed-in person and business, recent bills, and signing out. */
export function MoreScreen() {
  const t = useT()
  const me = useMe()
  const { can, signOut, reloadContext } = useAuth()
  const navigation = useNavigation()
  const [busy, setBusy] = useState(false)
  const sync = useSyncState()
  const offline = useOfflineSession()
  const waiting = sync.counts.pending

  return (
    <Screen>
      <Card>
        {offline ? (
          <Avatar userId={me.user.id} photoId={me.user.photoId} name={me.user.fullName} size={72} self />
        ) : (
          <PhotoPicker
            userId={me.user.id}
            photoId={me.user.photoId}
            name={me.user.fullName}
            self
            save={async (uri) => {
              await saveMyPhoto(uri)
              await reloadContext()
            }}
          />
        )}
        <Title>{me.user.fullName}</Title>
        <Muted>{me.user.userName}</Muted>
        {me.tenant && <Row label={t('Business')} value={me.tenant.displayName} />}
        {me.tenant?.code && <CopyRow label={t('Business code')} value={me.tenant.code} />}
      </Card>

      <Card>
        <LanguageChooser signedIn />
        <Muted>{t('The language of the screens, for you only. It is the same on the website and the phone app.')}</Muted>
      </Card>

      <LookSettings />

      {me.user.isPlatformAdmin && (
        <Card>
          <ListItem title={t('Plans')} subtitle={t('Which features each plan gives')} right="›" onPress={() => navigation.navigate('Plans')} />
          <ListItem title={t('System')} subtitle={t('Server, database and messages')} right="›" onPress={() => navigation.navigate('System')} />
        </Card>
      )}

      {can({ feature: 'MOBILE_APP' }) && (
        <Card>
          <ListItem
            title={t('Sync and offline billing')}
            subtitle={
              waiting > 0
                ? t('{n} waiting to send', { n: waiting })
                : sync.counts.conflict > 0
                  ? t('{n} for a manager to check', { n: sync.counts.conflict })
                  : t('Bills made without internet, and your PIN')
            }
            right="›"
            onPress={() => navigation.navigate('Sync')}
          />
        </Card>
      )}

      {can({ feature: 'PRODUCTS', permission: 'products.view' }) && (
        <Card>
          <ListItem title={t('Categories')} subtitle={t('Groups of products, the tabs of the billing screen')} right="›" onPress={() => navigation.navigate('Categories')} />
        </Card>
      )}

      {can({ feature: 'SALES', permission: 'sales.view' }) && (
        <Card>
          <ListItem title={t('Recent bills')} subtitle={t('Find a bill, see it again, send it')} right="›" onPress={() => navigation.navigate('Invoices')} />
        </Card>
      )}

      <Card>
        <Muted>
          {me.user.isPlatformAdmin
            ? t('The business profile, logo changes and the audit log are on the website.')
            : t('Reports, settings and users are on the web app.')}
        </Muted>
        {offline && <Muted>{t('Opened without internet with your PIN. Your access is checked again when the internet is back.')}</Muted>}
        <Button
          label={t('Refresh my access')}
          variant="outline"
          busy={busy}
          onPress={async () => {
            setBusy(true)
            await reloadContext()
            setBusy(false)
          }}
        />
        <Button
          label={t('Sign out')}
          variant="danger"
          onPress={() =>
            Alert.alert(
              t('Sign out?'),
              waiting > 0
                ? t('{n} bills made offline are not sent yet. They stay on this phone and are sent when you sign in again. You will need your password and the internet.', { n: waiting })
                : t('You will need your password to sign in again.'), [
              { text: t('Stay'), style: 'cancel' },
              { text: t('Sign out'), style: 'destructive', onPress: () => void signOut() },
            ])
          }
        />
      </Card>

      <SwitchCard />

      <Muted>
        {t('Server: {url}', { url: apiBaseUrl })}
      </Muted>
    </Screen>
  )
}
