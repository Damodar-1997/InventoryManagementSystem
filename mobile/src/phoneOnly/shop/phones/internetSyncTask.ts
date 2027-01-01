import * as BackgroundTask from 'expo-background-task'
import * as SecureStore from 'expo-secure-store'
import * as TaskManager from 'expo-task-manager'
import { AppState } from 'react-native'
import { internetSyncAvailable, internetSyncSetting, quietRound, sinceLastRun } from './internetSync'

/**
 * When internet sync runs (ADR 0031): while the app is open, every minute after something moved, slowing down to every
 * 5 minutes when nothing does (little battery and data, and few requests to the free helper); at once when the app
 * comes back to the front; and the phone's background task while the app is closed (the phone decides when: at most
 * every 15 minutes, later with battery saver). Must be imported when the app starts (index.ts), because the phone may
 * start the app only to run the task.
 */
export const INTERNET_SYNC_TASK = 'ims-internet-sync'

const FAST = 60_000
const SLOW = 5 * 60_000

TaskManager.defineTask(INTERNET_SYNC_TASK, async () => {
  // Only while this phone is a phone-only shop (it may have been switched to another use since).
  if ((await SecureStore.getItemAsync('ims.appMode').catch(() => null)) === 'shop') await quietRound()
  return BackgroundTask.BackgroundTaskResult.Success
})

async function scheduleBackground(): Promise<void> {
  try {
    const want = internetSyncAvailable() && (await internetSyncSetting()).on
    const registered = await TaskManager.isTaskRegisteredAsync(INTERNET_SYNC_TASK)
    if (want && !registered && (await BackgroundTask.getStatusAsync()) === BackgroundTask.BackgroundTaskStatus.Available) {
      await BackgroundTask.registerTaskAsync(INTERNET_SYNC_TASK, { minimumInterval: 15 })
    } else if (!want && registered) {
      await BackgroundTask.unregisterTaskAsync(INTERNET_SYNC_TASK)
    }
  } catch {
    // Expo Go and some phones do not allow background work: it syncs while the app is open.
  }
}

/** Starts internet sync while the shop is open; returns the stop. */
export function startInternetSync(): () => void {
  if (!internetSyncAvailable()) return () => undefined
  let timer: ReturnType<typeof setTimeout> | null = null
  let delay = FAST
  let stopped = false

  const round = async () => {
    timer = null
    const moved = await quietRound()
    delay = moved ? FAST : Math.min(delay * 2, SLOW)
    if (!stopped && AppState.currentState === 'active') timer = setTimeout(() => void round(), delay)
  }
  const start = () => {
    if (timer) clearTimeout(timer)
    delay = FAST
    // Back to the front after a short while: sync now; a quick switch away and back waits for the next turn.
    const since = sinceLastRun()
    timer = setTimeout(() => void round(), since === null || since > 30_000 ? 0 : FAST)
  }
  const pause = () => {
    if (timer) clearTimeout(timer)
    timer = null
  }

  void scheduleBackground()
  if (AppState.currentState === 'active') start()
  const subscription = AppState.addEventListener('change', (state) => {
    if (state === 'active') start()
    else if (state === 'background') {
      pause()
      void scheduleBackground()
    }
  })
  return () => {
    stopped = true
    pause()
    subscription.remove()
  }
}
