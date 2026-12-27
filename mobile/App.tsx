import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { NavigationContainer } from '@react-navigation/native'
import { StatusBar } from 'expo-status-bar'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { AuthProvider } from './src/auth'
import { sessionEndingCodes } from './src/authContext'
import { BillProvider } from './src/bill'
import { codeOf, messageOf } from './src/errors'
import { RootNavigator } from './src/RootNavigator'
import { endSession } from './src/session'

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
 */
export default function App() {
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <BillProvider>
            <NavigationContainer>
              <RootNavigator />
            </NavigationContainer>
          </BillProvider>
        </AuthProvider>
      </QueryClientProvider>
      <StatusBar style="dark" />
    </SafeAreaProvider>
  )
}
