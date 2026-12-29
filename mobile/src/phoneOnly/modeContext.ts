import { createContext, useContext } from 'react'

/**
 * What this phone is (design 10 §2):
 * - server: signs in to the server, exactly the app as before (also every phone that never chose anything);
 * - start: the "Use on this phone only" screen, before an activation code is accepted (not saved);
 * - shop: a phone-only shop;
 * - host: the app owner's phone, holding the shops and the signing key;
 * - live: a shop's staff phone working on the owner's phone over Wi-Fi (design 11 §4).
 * A phone that became a shop or a host stays one.
 */
export type AppMode = 'server' | 'start' | 'shop' | 'host' | 'live'

export interface ModeValue {
  mode: AppMode | null
  /** Moves between server and start freely; shop, host and live are saved. */
  setMode: (mode: AppMode) => Promise<void>
}

export const ModeContext = createContext<ModeValue | null>(null)

export function useAppMode(): ModeValue {
  const value = useContext(ModeContext)
  if (!value) throw new Error('useAppMode must be used inside AppModeProvider')
  return value
}

/** The server sign-in screen uses this to offer "Use on this phone only"; outside the provider it gives null. */
export function useOptionalAppMode(): ModeValue | null {
  return useContext(ModeContext)
}
