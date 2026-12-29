import type { MeContext } from '@ims/shared'
import { createContext, useContext } from 'react'
import type { Access } from '../../authContext'
import type { LocalHandler, LocalPlace } from '../../localApi'
import type { ShopBusiness, SignedInUser } from './identity'

/** Who is signed in on the shop phone, and what they may do (ShopSessionProvider, or LiveApp on a live phone). */
export interface ShopSessionValue {
  /** Which phone of the shop this is (design 11): the owner's main phone, a sync phone or a live phone. */
  place: LocalPlace
  /** Answers the screens' /api/v1 requests: this phone's engine, or the owner's phone for a live phone. */
  handler: LocalHandler
  changePassword: (current: string, next: string) => Promise<void>
  status: 'starting' | 'setUp' | 'signedOut' | 'signedIn'
  business: ShopBusiness | null
  user: SignedInUser | null
  /** The same shape as the server's /me/context, worked out on the phone. */
  context: MeContext | null
  signIn: (userName: string, password: string) => Promise<void>
  signOut: () => Promise<void>
  /** After the set-up, or a change to the user. */
  reload: () => Promise<void>
  can: (access: Access) => boolean
  chooseLanguage: (language: string) => Promise<void>
}

export const ShopSessionContext = createContext<ShopSessionValue | null>(null)

export function useShopSession(): ShopSessionValue {
  const value = useContext(ShopSessionContext)
  if (!value) throw new Error('useShopSession must be used inside ShopSessionProvider')
  return value
}
