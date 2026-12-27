import { useNavigation } from '@react-navigation/native'
import { useState } from 'react'
import { Alert } from 'react-native'
import { useAuth, useMe } from '../authContext'
import { apiBaseUrl } from '../config'
import { Button, Card, ListItem, Muted, Row, Screen, Title } from '../ui'

/** The signed-in person and business, recent bills, and signing out. */
export function MoreScreen() {
  const me = useMe()
  const { can, signOut, reloadContext } = useAuth()
  const navigation = useNavigation()
  const [busy, setBusy] = useState(false)

  return (
    <Screen>
      <Card>
        <Title>{me.user.fullName}</Title>
        <Muted>{me.user.userName}</Muted>
        {me.tenant && <Row label="Business" value={me.tenant.displayName} />}
        {me.tenant?.code && <Row label="Business code" value={me.tenant.code} />}
      </Card>

      {can({ feature: 'SALES', permission: 'sales.view' }) && (
        <Card>
          <ListItem title="Recent bills" subtitle="Find a bill, see it again, send it" right="›" onPress={() => navigation.navigate('Invoices')} />
        </Card>
      )}

      <Card>
        <Muted>Reports, settings, users and stock changes are on the web app.</Muted>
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
            Alert.alert('Sign out?', 'You will need your password to sign in again.', [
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
