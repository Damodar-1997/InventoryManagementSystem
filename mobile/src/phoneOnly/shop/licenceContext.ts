import type { LicenceEntry, LicenceMemory, LicenceState } from '@ims/shared/licence'
import { createContext, useContext } from 'react'

/** The shop phone's licence on screen (LicenceProvider). */
export interface LicenceValue {
  ready: boolean
  phoneCode: string
  memory: LicenceMemory
  state: LicenceState
  entry: LicenceEntry | null
  checking: boolean
  /** The last check-in's problem (no internet…), shown under Check now. */
  lastError: string | null
  checkNow: () => Promise<boolean>
}

export const LicenceContext = createContext<LicenceValue | null>(null)

export function useLicence(): LicenceValue {
  const value = useContext(LicenceContext)
  if (!value) throw new Error('useLicence must be used inside LicenceProvider')
  return value
}
