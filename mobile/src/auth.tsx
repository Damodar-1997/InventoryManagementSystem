import type { MeContext, TokenResponse } from '@ims/shared'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { AuthContext, type AuthState, type AuthValue } from './authContext'
import { api, authApi, onSessionEnd, refreshSession, signOut as endOnServer, storeTokens } from './session'

/** Signs in, keeps the user's business, features and permissions, and goes back to sign-in when the session ends. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'starting' })

  const loadContext = useCallback(async () => {
    const context = await api.getJson<MeContext>('/api/v1/me/context')
    setState({ status: 'signedIn', context })
  }, [])

  const afterTokens = useCallback(
    async (tokens: TokenResponse) => {
      await storeTokens(tokens)
      if (tokens.requires === 'password_change') setState({ status: 'changePassword' })
      else await loadContext()
    },
    [loadContext],
  )

  useEffect(() => onSessionEnd((reason) => setState({ status: 'signedOut', reason })), [])

  // On start: a saved refresh token signs the user straight in.
  useEffect(() => {
    void (async () => {
      try {
        if (await refreshSession()) {
          await loadContext()
          return
        }
      } catch {
        // Offline at start: show the sign-in screen; the saved session is kept for the next try.
      }
      setState((current) => (current.status === 'starting' ? { status: 'signedOut', reason: null } : current))
    })()
  }, [loadContext])

  const value = useMemo<AuthValue>(() => {
    const context = state.status === 'signedIn' ? state.context : null
    return {
      state,
      signIn: async (userName, password, twoFactorCode) => {
        const tokens = await authApi.send<TokenResponse>('POST', '/api/v1/auth/login', {
          userName,
          password,
          twoFactorCode: twoFactorCode || null,
          clientType: 'mobile',
        })
        await afterTokens(tokens)
      },
      changePassword: async (currentPassword, newPassword) => {
        const tokens = await api.send<TokenResponse>('POST', '/api/v1/auth/change-password', { currentPassword, newPassword, clientType: 'mobile' })
        await afterTokens(tokens)
      },
      signOut: endOnServer,
      reloadContext: async () => {
        try {
          await loadContext()
        } catch {
          // Kept as it is; the next request shows the problem.
        }
      },
      can: ({ feature, permission }) =>
        !!context && (!feature || context.enabledFeatures.includes(feature)) && (!permission || context.permissions.includes(permission)),
    }
  }, [state, afterTokens, loadContext])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
