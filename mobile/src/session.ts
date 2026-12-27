import { ApiError, createApiClient, type TokenResponse } from '@ims/shared'
import * as SecureStore from 'expo-secure-store'
import { apiBaseUrl } from './config'

/**
 * The signed-in session of the mobile app.
 *
 * - The access token (15 minutes) lives only in memory.
 * - The refresh token is kept in the phone's secure storage (Android Keystore / iOS Keychain), never in plain storage,
 *   so the app stays signed in after a restart until the session ends (docs/design/03 §2).
 * - Each refresh returns a new refresh token; the old one stops working (rotation), so it is saved straight away.
 */
const REFRESH_KEY = 'ims.refreshToken'

let accessToken: string | null = null
let refreshing: Promise<boolean> | null = null
const endListeners = new Set<(reason: SessionEndReason) => void>()

/** Why the app went back to the sign-in screen. */
export type SessionEndReason = { code: string; message: string } | null

export const api = createApiClient({
  baseUrl: apiBaseUrl,
  getAccessToken: () => accessToken,
  onUnauthorized: () => refreshSession(),
})

/** Sign-in and refresh calls: no token and no retry, so a refresh can never wait on itself. */
export const authApi = createApiClient({ baseUrl: apiBaseUrl })

/** Saves the tokens of a sign-in, password change or refresh. A limited token has no refresh token. */
export async function storeTokens(tokens: TokenResponse): Promise<void> {
  accessToken = tokens.accessToken
  if (tokens.refreshToken) {
    await SecureStore.setItemAsync(REFRESH_KEY, tokens.refreshToken)
  }
}

export function hasAccessToken(): boolean {
  return accessToken !== null
}

/**
 * Gets a new access token with the saved refresh token. Several requests failing at once share one refresh, because a
 * refresh token can be used only once. Returns false (and ends the session) when the server says no.
 */
export function refreshSession(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      const refreshToken = await SecureStore.getItemAsync(REFRESH_KEY)
      if (!refreshToken) return false
      const tokens = await authApi.send<TokenResponse>('POST', '/api/v1/auth/refresh', { refreshToken, clientType: 'mobile' })
      await storeTokens(tokens)
      return true
    } catch (error) {
      if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
        await endSession(error.code ? { code: error.code, message: error.message } : null)
      }
      return false
    } finally {
      refreshing = null
    }
  })()
  return refreshing
}

/** Forgets the tokens and tells the app to show the sign-in screen. */
export async function endSession(reason: SessionEndReason = null): Promise<void> {
  accessToken = null
  await SecureStore.deleteItemAsync(REFRESH_KEY)
  endListeners.forEach((listener) => listener(reason))
}

/** Signs out on the server too (best effort: the phone forgets the tokens even when offline). */
export async function signOut(): Promise<void> {
  try {
    if (accessToken) await api.send('POST', '/api/v1/auth/logout')
  } catch {
    // Offline or already ended: forgetting the tokens is enough.
  }
  await endSession()
}

export function onSessionEnd(listener: (reason: SessionEndReason) => void): () => void {
  endListeners.add(listener)
  return () => endListeners.delete(listener)
}

/** A new id for a bill or payment, so a retry after a network error is saved only once on the server. */
export function newTransactionId(): string {
  const random = globalThis.crypto?.randomUUID?.()
  if (random) return random
  // Hermes without crypto.randomUUID: a version-4 UUID from Math.random is enough for an idempotency key.
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}
