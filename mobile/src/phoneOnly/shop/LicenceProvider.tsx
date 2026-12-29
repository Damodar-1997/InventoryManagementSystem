import { decideLicence, emptyLicenceMemory, observeClock, type LicenceMemory, type LicenceState } from '@ims/shared/licence'
import * as Network from 'expo-network'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { appIsActive, onAppActive } from '../../appActive'
import { appVersion } from '../platform'
import { checkInNow, licenceMemory, phoneCode, saveLicenceMemory } from './licence'
import { LicenceContext, type LicenceValue } from './licenceContext'
import { syncRole } from './phones/role'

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
  const [syncPhone, setSyncPhone] = useState(false)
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

  // Start: the saved licence decides at once; the check-in runs behind it. A sync phone is licensed through the
  // owner's main phone: its entry names the main phone's code (design 11 §7).
  useEffect(() => {
    void (async () => {
      const role = await syncRole()
      setSyncPhone(role !== null)
      setCode(role?.mainPhoneCode ?? (await phoneCode()))
      remember(await licenceMemory())
      void checkNow()
    })()
  }, [checkNow, remember])

  // Every minute while the app is on the screen: decide again, and remember the latest time seen, so moving the clock
  // back is noticed. In the background it rests (the phone sleeps) and catches up when the app comes back.
  useEffect(() => {
    const decide = () => {
      const at = new Date()
      setNow(at)
      const current = latest.current
      if (!current) return
      const seen = observeClock(current, at)
      if (seen !== current) {
        remember(seen)
        void saveLicenceMemory(seen)
      }
    }
    const timer = setInterval(() => appIsActive() && decide(), DECIDE_EVERY)
    const stopWatching = onAppActive(decide)
    return () => {
      clearInterval(timer)
      stopWatching()
    }
  }, [remember])

  // Check in every few hours while open, and as soon as the internet comes back. A turn missed in the background is
  // made up when the app comes back.
  useEffect(() => {
    let missed = false
    const timer = setInterval(() => {
      if (appIsActive()) void checkNow()
      else missed = true
    }, CHECK_EVERY)
    const stopWatching = onAppActive(() => {
      if (!missed) return
      missed = false
      void checkNow()
    })
    const subscription = Network.addNetworkStateListener((network) => {
      if (appIsActive() && network.isConnected && network.isInternetReachable !== false) void checkNow()
    })
    return () => {
      clearInterval(timer)
      stopWatching()
      subscription.remove()
    }
  }, [checkNow])

  const value = useMemo<LicenceValue>(() => {
    const current = memory ?? emptyLicenceMemory
    let state = memory && code ? decideLicence(current, { now, phoneCode: code, appVersion }) : notActivated
    // A sync phone whose kind the app owner switched off keeps looking and syncing, nothing more.
    if (syncPhone && !state.stopped && !current.entry?.features.includes('PHONE_SYNC')) state = { ...state, stopped: 'phone_off' }
    return {
      ready: memory !== null && code !== '',
      phoneCode: code,
      memory: current,
      state,
      entry: current.entry,
      checking,
      lastError,
      checkNow,
      reload: async () => remember(await licenceMemory()),
    }
  }, [memory, code, now, checking, lastError, checkNow, syncPhone, remember])

  return <LicenceContext.Provider value={value}>{children}</LicenceContext.Provider>
}
