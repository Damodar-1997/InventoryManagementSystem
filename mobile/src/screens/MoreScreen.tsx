import { useNavigation } from '@react-navigation/native'
import { useState } from 'react'
import { Alert } from 'react-native'
import { useAuth, useMe, useOfflineSession } from '../authContext'
import { apiBaseUrl } from '../config'
import { useSyncState } from '../offline/sync'
import { Button, Card, ListItem, Muted, Row, Screen, Title } from '../ui'

/** The signed-in person and business, recent bills, and signing out. */
export function MoreScreen() {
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
        <Title>{me.user.fullName}</Title>
        <Muted>{me.user.userName}</Muted>
        {me.tenant && <Row label="Business" value={me.tenant.displayName} />}
        {me.tenant?.code && <Row label="Business code" value={me.tenant.code} />}
      </Card>

      {me.user.isPlatformAdmin && (
        <Card>
          <ListItem title="Plans" subtitle="Which features each plan gives" right="›" onPress={() => navigation.navigate('Plans')} />
          <ListItem title="System" subtitle="Server, database and messages" right="›" onPress={() => navigation.navigate('System')} />
        </Card>
      )}

      {can({ feature: 'MOBILE_APP' }) && (
        <Card>
          <ListItem
            title="Sync and offline billing"
            subtitle={waiting > 0 ? `${waiting} waiting to send` : sync.counts.conflict > 0 ? `${sync.counts.conflict} for a manager to check` : 'Bills made without internet, and your PIN'}
            right="›"
            onPress={() => navigation.navigate('Sync')}
          />
        </Card>
      )}

      {can({ feature: 'SALES', permission: 'sales.view' }) && (
        <Card>
          <ListItem title="Recent bills" subtitle="Find a bill, see it again, send it" right="›" onPress={() => navigation.navigate('Invoices')} />
        </Card>
      )}

      <Card>
        <Muted>
          {me.user.isPlatformAdmin
            ? 'The business profile, logo changes and the audit log are on the website.'
            : 'Reports, settings and users are on the web app.'}
        </Muted>
        {offline && <Muted>Opened without internet with your PIN. Your access is checked again when the internet is back.</Muted>}
        <Button
          label="Refresh my access"
          variant="outline"
          busy={busy}
          onPress={async () => {
            setBusy(true)
            await reloadContext()
            setBusy(false)
          }}
        />
        <Button
          label="Sign out"
          variant="danger"
          onPress={() =>
            Alert.alert(
              'Sign out?',
              waiting > 0
                ? `${waiting} made offline are not sent yet. They stay on this phone and are sent when you sign in again. You will need your password and the internet.`
                : 'You will need your password to sign in again.', [
              { text: 'Stay', style: 'cancel' },
              { text: 'Sign out', style: 'destructive', onPress: () => void signOut() },
            ])
          }
        />
      </Card>

      <Muted>
        Server: {apiBaseUrl}
      </Muted>
    </Screen>
  )
}
