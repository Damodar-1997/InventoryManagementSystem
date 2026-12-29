import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StatusBar } from 'expo-status-bar'
import { useEffect } from 'react'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { AuthProvider } from './src/auth'
import { sessionEndingCodes } from './src/authContext'
import { BillProvider } from './src/bill'
import { codeOf, messageOf } from './src/errors'
import { RootNavigator } from './src/RootNavigator'
import { cleanStorageSoon } from './src/storageCleanup'
import { endSession } from './src/session'
import { HostApp } from './src/phoneOnly/host/HostApp'
import { AppModeProvider } from './src/phoneOnly/mode'
import { useAppMode } from './src/phoneOnly/modeContext'
import { LiveApp } from './src/phoneOnly/shop/phones/LiveApp'
import { ShopApp } from './src/phoneOnly/shop/ShopApp'
import { StartScreen } from './src/phoneOnly/StartScreen'
import { Loading } from './src/ui'
import { LookNavigation } from './src/LookNavigation'
import { isDark, useLookVersion } from './src/theme'
import { ToastHost } from './src/toast'
import { setNativePbkdf2 } from '@ims/shared/licence'
import { nativePbkdf2Sha256 } from './modules/fast-kdf'

// Passwords are checked with the phone's own fast PBKDF2 when this build has it (checked first against known answers).
void setNativePbkdf2(nativePbkdf2Sha256)

/** When the server says this user may no longer use the app (mobile app switched off, business suspended), sign out. */
function endIfBlocked(error: unknown) {
  const code = codeOf(error)
  if (code && sessionEndingCodes.has(code)) void endSession({ code, message: messageOf(error) })
}

const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: endIfBlocked }),
  mutationCache: new MutationCache({ onError: endIfBlocked }),
  defaultOptions: {
    queries: { staleTime: 30_000, retry: 1 },
    // A bill or payment is never retried by itself: the person sees the error and decides.
    mutations: { retry: false },
  },
})

/**
 * The mobile app (Phase 9): works online against the same /api/v1 as the web app, and bills without internet from a
 * copy saved on the phone, sending the work when the internet is back (docs/design/05-offline-sync.md).
 *
 * The same app also runs without a server (ADR 0020): as a phone-only shop, or as the app owner's phone that switches
 * shops on and off. AppModeProvider decides which; a phone that never chose stays a server phone, as before.
 */
export default function App() {
  // Deletes files the app needed only for a moment, so it does not grow by itself (src/storageCleanup.ts).
  useEffect(() => cleanStorageSoon(), [])
  // A new look (More → Look) draws the toasts and the status bar again too.
  const look = useLookVersion()
  return (
    <SafeAreaProvider>
      <AppModeProvider>
        <ModeGate />
      </AppModeProvider>
      <ToastHost key={look} />
      <StatusBar style={isDark ? 'light' : 'dark'} />
    </SafeAreaProvider>
  )
}

function ModeGate() {
  const { mode } = useAppMode()
  if (mode === null) return <Loading kind="spinner" />
  if (mode === 'shop') return <ShopApp />
  if (mode === 'host') return <HostApp />
  if (mode === 'live') return <LiveApp />
  if (mode === 'start') return <StartScreen />
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BillProvider>
          <LookNavigation>
            <RootNavigator />
          </LookNavigation>
        </BillProvider>
      </AuthProvider>
    </QueryClientProvider>
  )
}
