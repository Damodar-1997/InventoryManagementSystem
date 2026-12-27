import { useOfflineSession } from '../authContext'
import { useOnline } from './network'
import { useSyncState } from './sync'

/** Screens use the phone's saved copy: no internet (or opened with the PIN), and the copy is there. */
export function useOfflineMode(): boolean {
  const online = useOnline()
  const offlineSession = useOfflineSession()
  const sync = useSyncState()
  return (!online || offlineSession) && sync.offlineReady
}
