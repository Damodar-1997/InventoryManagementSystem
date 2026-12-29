import { useSyncExternalStore } from 'react'
import { ApiError, createApiClient, type AuthenticatedUser, type ForgotPasswordRequest, type ResetPasswordWithCodeRequest, type TokenResponse } from '@ims/shared'
import { queryClient } from './queryClient'
import { rememberFetch, setRememberMe } from './remember'

/**
 * Web session (docs/design/03 §2). The access token lives in memory only, never in localStorage, so an injected
 * script cannot read it from storage. The refresh token is an HttpOnly cookie the page never sees: after a reload the
 * app asks /auth/refresh for a new access token.
 */
export type AuthStatus = 'loading' | 'signedOut' | 'signedIn' | 'limited'

export interface AuthState {
  status: AuthStatus
  accessToken: string | null
  user: AuthenticatedUser | null
  /** Set when the token is limited to one step (change a temporary password, enrol two-factor). */
  requires: TokenResponse['requires']
}

const signedOut: AuthState = { status: 'signedOut', accessToken: null, user: null, requires: null }

let state: AuthState = { ...signedOut, status: 'loading' }
const listeners = new Set<() => void>()
let refreshing: Promise<boolean> | null = null

// Auth calls use their own client: no bearer token, no refresh-on-401 loop.
const authApi = createApiClient({ baseUrl: '', fetch: rememberFetch })

function setState(next: AuthState) {
  // Another user (or nobody): drop everything cached for the previous one.
  if (next.user?.id !== state.user?.id) queryClient.removeQueries()
  state = next
  for (const listener of listeners) listener()
}

export const auth = {
  get state() {
    return state
  },

  get accessToken() {
    return state.accessToken
  },

  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },

  /** Stores tokens from any sign-in step. */
  apply(tokens: TokenResponse) {
    setState({
      status: tokens.requires ? 'limited' : 'signedIn',
      accessToken: tokens.accessToken,
      user: tokens.user,
      requires: tokens.requires,
    })
  },

  /** Forgot password: asks for a code by e-mail (or help from the Owner). The server answers the same for every name. */
  async forgotPassword(login: string) {
    await authApi.send('POST', '/api/v1/auth/forgot-password', { login } satisfies ForgotPasswordRequest)
  },

  /** Sets a new password with the e-mailed code. The user then signs in as usual. */
  async resetPassword(body: ResetPasswordWithCodeRequest) {
    await authApi.send('POST', '/api/v1/auth/reset-password', body)
  },

  /**
   * With two-factor on: the authenticator code, or a one-time backup code when the phone is lost. `remember` false:
   * the sign-in ends when the browser closes (lib/remember.ts).
   */
  async login(userName: string, password: string, twoFactorCode?: string, backupCode?: string, remember = true) {
    setRememberMe(remember)
    const tokens = await authApi.send<TokenResponse>('POST', '/api/v1/auth/login', {
      userName,
      password,
      twoFactorCode: twoFactorCode || null,
      backupCode: backupCode || null,
      clientType: 'web',
    })
    auth.apply(tokens)
    return tokens
  },

  /**
   * Gets a new access token from the refresh cookie. Concurrent callers share one request, and tabs take turns (Web
   * Locks): refresh tokens rotate on every use, and a second tab sending the token the first tab just rotated would
   * look like token theft to the server, which then ends the session everywhere.
   */
  refresh(): Promise<boolean> {
    const call = () => authApi.send<TokenResponse>('POST', '/api/v1/auth/refresh', { clientType: 'web' })
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
    refreshing ??= (locks ? locks.request('ims-auth-refresh', call) : call())
      .then((tokens) => {
        auth.apply(tokens)
        return true
      })
      .catch((error: unknown) => {
        if (!(error instanceof ApiError) || error.status === 401 || error.status === 403) setState(signedOut)
        else if (state.status === 'loading') setState(signedOut)
        return false
      })
      .finally(() => {
        refreshing = null
      })
    return refreshing
  },

  async logout() {
    const token = state.accessToken
    setState(signedOut)
    channel?.postMessage('logout')
    if (token) {
      await authApi.send('POST', '/api/v1/auth/logout', undefined, { headers: { Authorization: `Bearer ${token}` } }).catch(() => undefined)
    }
  },

  /** Test hook: start from a known state. */
  reset(next: Partial<AuthState> = {}) {
    refreshing = null
    setState({ ...signedOut, ...next })
  },
}

// Signing out in one tab signs out the others (they share the refresh cookie, which the server has just revoked).
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('ims-auth') : undefined
channel?.addEventListener('message', (event: MessageEvent) => {
  if (event.data === 'logout' && state.status !== 'signedOut') setState(signedOut)
})

export function useAuth(): AuthState {
  return useSyncExternalStore(auth.subscribe, () => state, () => state)
}

/** Where to go after signing in: back to the page that sent the user to sign in, never to another site. */
export function returnPath(state: unknown): string {
  const from = (state as { from?: unknown } | null)?.from
  return typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') && !from.startsWith('/login') ? from : '/'
}
