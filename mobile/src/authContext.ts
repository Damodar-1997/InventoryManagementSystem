import type { MeContext } from '@ims/shared'
import { createContext, useContext } from 'react'
import type { SessionEndReason } from './session'

/**
 * Where the app is in signing in:
 * - starting: reading the saved session
 * - signedOut: show the sign-in screen (with the reason, e.g. the mobile app was switched off)
 * - changePassword: signed in with a temporary password; only a new password can be set
 * - signedIn: the user's business, features and permissions are known
 */
export type AuthState =
  | { status: 'starting' }
  | { status: 'signedOut'; reason: SessionEndReason }
  | { status: 'changePassword' }
  | { status: 'signedIn'; context: MeContext }

/** What the screens can check, like the web app's useCan: a feature of the business and a permission of the user. */
export interface Access {
  feature?: string
  permission?: string
}

export interface AuthValue {
  state: AuthState
  signIn: (userName: string, password: string, twoFactorCode?: string) => Promise<void>
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>
  signOut: () => Promise<void>
  reloadContext: () => Promise<void>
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

/** Codes after which the app must go back to the sign-in screen, with the server's message. */
export const sessionEndingCodes = new Set(['mobile_not_allowed', 'tenant_inactive', 'user_inactive'])
