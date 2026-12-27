import * as BackgroundTask from 'expo-background-task'
import * as TaskManager from 'expo-task-manager'
import { refreshSession } from '../session'
import { savedAccess } from './lock'
import { setSyncUser, syncNow } from './sync'

/**
 * Sends waiting offline work when the app is closed (docs/design/05 §4.4). The phone decides when it runs (at most
 * every 15 minutes, usually when charging or on Wi-Fi). It signs in with the saved session and does one sync run.
 * Must be imported when the app starts (index.ts), because the phone may start the app only to run it.
 */
export const SYNC_TASK = 'ims-offline-sync'

TaskManager.defineTask(SYNC_TASK, async () => {
  try {
    const access = await savedAccess()
    if (!access || !(await refreshSession())) return BackgroundTask.BackgroundTaskResult.Success
    await setSyncUser(access.context)
    await syncNow({ force: true })
    return BackgroundTask.BackgroundTaskResult.Success
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed
  }
})

/** Asks the phone to run the task, for a user who bills offline; ignored where background work is not allowed. */
export async function scheduleBackgroundSync(on: boolean): Promise<void> {
  try {
    const registered = await TaskManager.isTaskRegisteredAsync(SYNC_TASK)
    if (on && !registered && (await BackgroundTask.getStatusAsync()) === BackgroundTask.BackgroundTaskStatus.Available) {
      await BackgroundTask.registerTaskAsync(SYNC_TASK, { minimumInterval: 15 })
    } else if (!on && registered) {
      await BackgroundTask.unregisterTaskAsync(SYNC_TASK)
    }
  } catch {
    // Expo Go and some phones do not allow background work: the app syncs when it is open.
  }
}
