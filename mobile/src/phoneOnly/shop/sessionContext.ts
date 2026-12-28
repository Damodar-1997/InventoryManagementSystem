import type { MeContext } from '@ims/shared'
import { createContext, useContext } from 'react'
import type { Access } from '../../authContext'
import type { ShopBusiness, SignedInUser } from './identity'

/** Who is signed in on the shop phone, and what they may do (ShopSessionProvider). */
export interface ShopSessionValue {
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
