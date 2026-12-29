import { Directory, File, Paths } from 'expo-file-system'
import { appIsActive } from './appActive'

/**
 * Keeps the app's storage small (design 10 §4.11). Files the app only needed for a moment are deleted, so the app does
 * not grow by itself over the months:
 *
 * - photos from the camera or the gallery, and their resized copies (Expo's `ImagePicker` and `ImageManipulator`
 *   folders in the cache): the picture kept is the small WebP copy, saved elsewhere;
 * - files made only to be shared (backup, package, sync and phone files): the share box has long finished with them;
 * - pictures received from a live phone and half-written files;
 * - a live phone's copies of the main phone's pictures not changed for 30 days (fetched again when needed).
 *
 * It runs once, a little after the app starts, only while the app is on the screen. Nothing the shop needs is touched:
 * the shop's own pictures (`shop-pictures`) and its database are never deleted here.
 */
const HOUR = 3_600_000
const SHORT_LIVED = HOUR
const LIVE_PICTURES = 30 * 24 * HOUR
const START_AFTER_MS = 30_000

/** Files made only to be shared, or only for a moment, in the top of the cache folder. */
const temporaryName = /\.(imsbackup|imssync|imsjoin|new)$|^shop-package-.*\.zip$|^incoming-/

let done = false

export function cleanStorageSoon(): void {
  if (done) return
  done = true
  setTimeout(() => {
    if (appIsActive()) cleanStorage()
    else done = false // try again at the next start
  }, START_AFTER_MS)
}

export function cleanStorage(now = Date.now()): void {
  const cache = new Directory(Paths.cache)
  if (!cache.exists) return
  for (const entry of safeList(cache)) {
    if (entry instanceof File) {
      if (temporaryName.test(entry.name)) deleteIfOlder(entry, now - SHORT_LIVED)
    } else if (entry.name === 'ImagePicker' || entry.name === 'ImageManipulator') {
      for (const file of safeList(entry)) if (file instanceof File) deleteIfOlder(file, now - SHORT_LIVED)
    } else if (entry.name === 'live-pictures') {
      for (const file of safeList(entry)) if (file instanceof File) deleteIfOlder(file, now - LIVE_PICTURES)
    }
  }
}

/** Deletes a file in the app's cache at once (a photo already copied elsewhere); never a file outside the cache. */
export function deleteCacheFile(uri: string | null | undefined): void {
  if (!uri || !uri.startsWith(Paths.cache.uri)) return
  try {
    const file = new File(uri)
    if (file.exists) file.delete()
  } catch {
    // Left for cleanStorage.
  }
}

function safeList(folder: Directory): (Directory | File)[] {
  try {
    return folder.list()
  } catch {
    return []
  }
}

function deleteIfOlder(file: File, before: number): void {
  try {
    const changed = file.lastModified ?? 0
    if (changed > 0 && changed < before) file.delete()
  } catch {
    // In use or already gone: left for next time.
  }
}
