import { decideLicence, emptyLicenceMemory, observeClock, type LicenceMemory, type LicenceState } from '@ims/shared/licence'
import * as Network from 'expo-network'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { appVersion } from '../platform'
import { checkInNow, licenceMemory, phoneCode, saveLicenceMemory } from './licence'
import { LicenceContext, type LicenceValue } from './licenceContext'

const CHECK_EVERY = 3 * 3_600_000
const DECIDE_EVERY = 60_000

const notActivated: LicenceState = { stopped: 'not_activated', warnings: [], checkInBy: null }

/**
 * Keeps the shop's licence on screen (design 10 §4.4–4.5): the saved entry decides at once, and is decided again
 * every minute; the check-in runs behind it on start, every 3 hours, and when the internet comes back.
 */
export function LicenceProvider({ children }: { children: ReactNode }) {
  const [code, setCode] = useState('')
  const [memory, setMemory] = useState<LicenceMemory | null>(null)
  const [now, setNow] = useState(() => new Date())
  const [checking, setChecking] = useState(false)
  const [lastError, setLastError] = useState<string | null>(null)
  const running = useRef<Promise<boolean> | null>(null)
  const latest = useRef<LicenceMemory | null>(null)

  const remember = useCallback((next: LicenceMemory) => {
    latest.current = next
    setMemory(next)
  }, [])

  const checkNow = useCallback((): Promise<boolean> => {
    running.current ??= (async () => {
      setChecking(true)
      try {
        remember(await checkInNow())
        setLastError(null)
        return true
      } catch (error) {
        setLastError(error instanceof Error ? error.message : String(error))
        return false
      } finally {
        setChecking(false)
        setNow(new Date())
        running.current = null
      }
    })()
    return running.current
  }, [remember])

  // Start: the saved licence decides at once; the check-in runs behind it.
  useEffect(() => {
    void (async () => {
      setCode(await phoneCode())
      remember(await licenceMemory())
      void checkNow()
    })()
  }, [checkNow, remember])

  // Every minute: decide again, and remember the latest time seen, so moving the clock back is noticed.
  useEffect(() => {
    const timer = setInterval(() => {
      const at = new Date()
      setNow(at)
      const current = latest.current
      if (!current) return
      const seen = observeClock(current, at)
      if (seen !== current) {
        remember(seen)
        void saveLicenceMemory(seen)
      }
    }, DECIDE_EVERY)
    return () => clearInterval(timer)
  }, [remember])

  // Check in every few hours while open, and as soon as the internet comes back.
  useEffect(() => {
    const timer = setInterval(() => void checkNow(), CHECK_EVERY)
    const subscription = Network.addNetworkStateListener((network) => {
      if (network.isConnected && network.isInternetReachable !== false) void checkNow()
    })
    return () => {
      clearInterval(timer)
      subscription.remove()
    }
  }, [checkNow])

  const value = useMemo<LicenceValue>(() => {
    const current = memory ?? emptyLicenceMemory
    return {
      ready: memory !== null && code !== '',
      phoneCode: code,
      memory: current,
      state: memory && code ? decideLicence(current, { now, phoneCode: code, appVersion }) : notActivated,
      entry: current.entry,
      checking,
      lastError,
      checkNow,
    }
  }, [memory, code, now, checking, lastError, checkNow])

  return <LicenceContext.Provider value={value}>{children}</LicenceContext.Provider>
}
