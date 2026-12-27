import type { MeContext, TokenResponse } from '@ims/shared'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { AuthContext, type AuthState, type AuthValue } from './authContext'
import { scheduleBackgroundSync } from './offline/background'
import { checkPin, fingerprintOn, forgetOfflineAccess, offlineUnlockable, saveAccess, unlockWithFingerprint } from './offline/lock'
import { isNetworkError, isOnline, onOnlineChange } from './offline/network'
import { clearCache } from './offline/store'
import { setSyncUser, startAutoSync, syncNow, userFromContext } from './offline/sync'
import { api, authApi, endSession, onSessionEnd, refreshSessionResult, signOut as endOnServer, storeTokens } from './session'

/**
 * Signs in, keeps the user's business, features and permissions, and goes back to sign-in when the session ends.
 * Without internet at start, a user who set a PIN opens the app with the access saved at the last online sign-in
 * (docs/design/05 §6); when the internet comes back the session is confirmed with the server again.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'starting' })

  const loadContext = useCallback(async () => {
    const context = await api.getJson<MeContext>('/api/v1/me/context')
    // The Super Admin (no business) never opens the app offline with a PIN: their access is not kept on the phone.
    if (context.tenant) await saveAccess(context)
    else await forgetOfflineAccess()
    await setSyncUser(context)
    setState({ status: 'signedIn', context, offline: false })
    void scheduleBackgroundSync(!!userFromContext(context)?.offlineAllowed)
    void syncNow({ force: true })
  }, [])

  const afterTokens = useCallback(
    async (tokens: TokenResponse) => {
      await storeTokens(tokens)
      if (tokens.requires === 'password_change') setState({ status: 'changePassword' })
      else await loadContext()
    },
    [loadContext],
  )

  // When the session ends (sign-out, or the server ended it) nothing of the user's access or saved data stays.
  // Work waiting in the outbox is kept: it is sent when that user signs in again.
  useEffect(
    () =>
      onSessionEnd((reason) => {
        void (async () => {
          await forgetOfflineAccess()
          await clearCache()
          await setSyncUser(null)
          await scheduleBackgroundSync(false)
          setState({ status: 'signedOut', reason })
        })()
      }),
    [],
  )

  // On start: a saved refresh token signs the user straight in; without internet, the PIN may open the app.
  useEffect(() => {
    startAutoSync()
    void (async () => {
      try {
        const result = await refreshSessionResult()
        if (result === 'ok') {
          await loadContext()
          return
        }
        if (result === 'offline') {
          const saved = await offlineUnlockable()
          if (saved) {
            setState({ status: 'locked', context: saved.context, until: saved.until })
            return
          }
        }
      } catch (error) {
        // Offline at start without a PIN: show the sign-in screen; the saved session is kept for the next try.
        if (!isNetworkError(error)) console.warn(error)
      }
      setState((current) => (current.status === 'starting' ? { status: 'signedOut', reason: null } : current))
    })()
  }, [loadContext])

  // Opened offline: when the internet is back, confirm the session with the server (new token, fresh permissions).
  const offline = state.status === 'signedIn' && state.offline
  useEffect(() => {
    if (!offline) return
    const tryOnline = () => {
      if (!isOnline()) return
      void refreshSessionResult()
        .then((result) => (result === 'ok' ? loadContext() : undefined))
        .catch(() => undefined)
    }
    tryOnline()
    return onOnlineChange(tryOnline)
  }, [offline, loadContext])

  const value = useMemo<AuthValue>(() => {
    const context = state.status === 'signedIn' ? state.context : null
    const openOffline = async () => {
      if (state.status !== 'locked') return
      await setSyncUser(state.context)
      setState({ status: 'signedIn', context: state.context, offline: true })
    }
    return {
      state,
      signIn: async (userName, password, twoFactorCode, backupCode) => {
        const tokens = await authApi.send<TokenResponse>('POST', '/api/v1/auth/login', {
          userName,
          password,
          twoFactorCode: twoFactorCode || null,
          backupCode: backupCode || null,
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
      unlock: async (pin) => {
        const check = await checkPin(pin)
        if (check.ok) await openOffline()
        else if (check.attemptsLeft === 0) await endSession({ code: 'pin_locked', message: 'Too many wrong PINs. Sign in with your password when you have internet.' })
        return check
      },
      unlockWithFingerprint: async () => {
        if (state.status !== 'locked' || !(await fingerprintOn()) || !(await unlockWithFingerprint())) return false
        await openOffline()
        return true
      },
      can: ({ feature, permission }) =>
        !!context && (!feature || context.enabledFeatures.includes(feature)) && (!permission || context.permissions.includes(permission)),
    }
  }, [state, afterTokens, loadContext])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
