import { createNativeStackNavigator } from '@react-navigation/native-stack'
import { QueryClientProvider } from '@tanstack/react-query'
import { useEffect } from 'react'
import { LookNavigation } from '../../LookNavigation'
import { colors } from '../../theme'
import { startDriveTimer } from './driveTask'
import { startInternetSync } from './phones/internetSyncTask'
import { Loading } from '../../ui'
import { LicenceProvider } from './LicenceProvider'
import { useLicence } from './licenceContext'
import { shopQueryClient } from './queryClient'
import { ShopSessionProvider } from './session'
import { useShopSession } from './sessionContext'
import { ShopSetUpScreen, ShopSignInScreen } from './SetUpScreens'
import { ForcedPasswordScreen, ShopWorkspace } from './ShopWorkspace'

/**
 * The phone-only shop (ADR 0020): set-up and sign-in, then the shop itself (ShopWorkspace) with billing, products,
 * stock, customers, people, settings, reports and backup, all on this phone.
 */
type EntryParams = { Entry: undefined }
const Entry = createNativeStackNavigator<EntryParams>()

export function ShopApp() {
  return (
    <QueryClientProvider client={shopQueryClient}>
      <LicenceProvider>
        <ShopSessionProvider>
          <ShopGate />
        </ShopSessionProvider>
      </LicenceProvider>
    </QueryClientProvider>
  )
}

function ShopGate() {
  const session = useShopSession()
  const licence = useLicence()
  const setUp = session.status !== 'starting' && session.status !== 'setUp'
  // The automatic Google Drive copy (ADR 0027) checks while the shop is open, also on the sign-in screen.
  useEffect(() => (setUp ? startDriveTimer() : undefined), [setUp])
  // Internet sync with the shop's other phones (ADR 0031), also while nobody is signed in.
  useEffect(() => (setUp ? startInternetSync() : undefined), [setUp])
  if (session.status === 'starting' || !licence.ready) return <Loading kind="spinner" />

  if (session.status === 'signedIn') {
    if (!session.context) return <Loading kind="spinner" />
    if (session.user?.mustChangePassword) return <ForcedPasswordScreen />
    return <ShopWorkspace key={session.user?.id} />
  }

  return (
    <LookNavigation>
      <Entry.Navigator screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
        <Entry.Screen name="Entry" component={session.status === 'setUp' ? ShopSetUpScreen : ShopSignInScreen} />
      </Entry.Navigator>
    </LookNavigation>
  )
}
