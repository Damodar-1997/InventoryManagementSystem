import * as SecureStore from 'expo-secure-store'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ModeContext, type AppMode } from './modeContext'

const MODE_KEY = 'ims.appMode'

/** Reads and keeps what this phone is (modeContext.ts). */
export function AppModeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<AppMode | null>(null)

  useEffect(() => {
    void (async () => {
      try {
        const saved = await SecureStore.getItemAsync(MODE_KEY)
        setModeState(saved === 'shop' || saved === 'host' || saved === 'live' ? saved : 'server')
      } catch {
        setModeState('server')
      }
    })()
  }, [])

  const setMode = useCallback(async (next: AppMode) => {
    if (next === 'shop' || next === 'host' || next === 'live') await SecureStore.setItemAsync(MODE_KEY, next)
    else await SecureStore.deleteItemAsync(MODE_KEY)
    setModeState(next)
  }, [])

  const value = useMemo(() => ({ mode, setMode }), [mode, setMode])
  return <ModeContext.Provider value={value}>{children}</ModeContext.Provider>
}
