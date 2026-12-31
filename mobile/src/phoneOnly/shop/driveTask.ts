import * as BackgroundTask from 'expo-background-task'
import * as TaskManager from 'expo-task-manager'
import { AppState } from 'react-native'
import { backUpIfDue, setDriveTaskScheduler } from './driveBackup'

/**
 * When the automatic Google Drive copy runs (ADR 0027): a check every minute while the app is open, one when the app
 * goes to the background, and the phone's background task while the app is closed (the phone decides when: at most
 * every 15 minutes, later with battery saver). Must be imported when the app starts (index.ts), because the phone may
 * start the app only to run the task.
 */
export const DRIVE_TASK = 'ims-drive-backup'

TaskManager.defineTask(DRIVE_TASK, async () => {
  try {
    await backUpIfDue('task')
    return BackgroundTask.BackgroundTaskResult.Success
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed
  }
})

setDriveTaskScheduler(async (every) => {
  try {
    const registered = await TaskManager.isTaskRegisteredAsync(DRIVE_TASK)
    if (registered) await BackgroundTask.unregisterTaskAsync(DRIVE_TASK)
    if (every > 0 && (await BackgroundTask.getStatusAsync()) === BackgroundTask.BackgroundTaskStatus.Available) {
      await BackgroundTask.registerTaskAsync(DRIVE_TASK, { minimumInterval: Math.max(15, every) })
    }
  } catch {
    // Expo Go and some phones do not allow background work: the copy is made while the app is open.
  }
})

/** Starts the checks while the shop is open; returns the stop. One cheap database read a minute when nothing changed. */
export function startDriveTimer(): () => void {
  let timer: ReturnType<typeof setInterval> | null = null
  const start = () => {
    timer ??= setInterval(() => void backUpIfDue('tick'), 60_000)
    void backUpIfDue('tick')
  }
  const stop = () => {
    if (timer) clearInterval(timer)
    timer = null
  }
  if (AppState.currentState === 'active') start()
  const subscription = AppState.addEventListener('change', (state) => {
    if (state === 'active') start()
    else if (state === 'background') {
      stop()
      void backUpIfDue('background')
    }
  })
  return () => {
    stop()
    subscription.remove()
  }
}
