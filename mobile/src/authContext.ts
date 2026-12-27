import type { MeContext } from '@ims/shared'
import { createContext, useContext } from 'react'
import type { PinCheck } from './offline/lock'
import type { SessionEndReason } from './session'

/**
 * Where the app is in signing in:
 * - starting: reading the saved session
 * - signedOut: show the sign-in screen (with the reason, e.g. the mobile app was switched off)
 * - changePassword: signed in with a temporary password; only a new password can be set
 * - locked: no internet at start; the PIN (or fingerprint) opens the app with the access saved at the last online
 *   sign-in, until the business's grace period runs out
 * - signedIn: the user's business, features and permissions are known (offline: from the saved access)
 */
export type AuthState =
  | { status: 'starting' }
  | { status: 'signedOut'; reason: SessionEndReason }
  | { status: 'changePassword' }
  | { status: 'locked'; context: MeContext; until: Date }
  | { status: 'signedIn'; context: MeContext; offline: boolean }

/** What the screens can check, like the web app's useCan: a feature of the business and a permission of the user. */
export interface Access {
  feature?: string
  permission?: string
}

export interface AuthValue {
  state: AuthState
  /** With two-factor on: the authenticator code, or a one-time backup code when the phone is lost. */
  signIn: (userName: string, password: string, twoFactorCode?: string, backupCode?: string) => Promise<void>
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>
  signOut: () => Promise<void>
  reloadContext: () => Promise<void>
  /** Opens a locked app with the PIN. */
  unlock: (pin: string) => Promise<PinCheck>
  unlockWithFingerprint: () => Promise<boolean>
  can: (access: Access) => boolean
}

export const AuthContext = createContext<AuthValue | null>(null)

export function useAuth(): AuthValue {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used inside AuthProvider')
  return value
}

/** The signed-in context; only for screens shown after sign-in. */
export function useMe(): MeContext {
  const { state } = useAuth()
  if (state.status !== 'signedIn') throw new Error('Not signed in')
  return state.context
}

/** Signed in from the saved access, without the server: online-only screens say so. */
export function useOfflineSession(): boolean {
  const { state } = useAuth()
  return state.status === 'signedIn' && state.offline
}

/** Codes after which the app must go back to the sign-in screen, with the server's message. */
export const sessionEndingCodes = new Set(['mobile_not_allowed', 'tenant_inactive', 'user_inactive'])
