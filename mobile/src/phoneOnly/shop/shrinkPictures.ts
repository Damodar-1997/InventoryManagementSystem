import { File, FileMode, Paths } from 'expo-file-system'
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator'
import * as SecureStore from 'expo-secure-store'
import { appIsActive } from '../../appActive'
import { pictureQuality } from '../../pictures'
import { pictureFolder } from './engine/catalog'

/**
 * Once per phone (design 10 §4.9): product pictures saved by older versions (JPEG) are saved again as WebP, so they
 * take about half the room. Gentle on the phone, so it never slows the app, heats it or drains the battery:
 *
 * - it starts a while after sign-in, one picture at a time, with a rest between pictures;
 * - each picture is opened once and kept at its own size (no resizing, so no loss of sharpness);
 * - it stops as soon as the app leaves the screen, and carries on at the next start (done pictures are skipped);
 * - a picture is replaced only when the new one is clearly smaller (a quarter or more); otherwise it stays as it is.
 *
 * The picture's id stays the same, so bills, backups, packages and staff phones need nothing new.
 */
const DONE_KEY = 'ims.shop.picturesShrunk'
const KEEP_IF_ABOVE = 0.75
const START_AFTER_MS = 20_000
const REST_MS = 400

let running = false

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** True when the file starts like a JPEG (reads only its first 3 bytes). */
function isJpeg(file: File): boolean {
  const handle = file.open(FileMode.ReadOnly)
  try {
    const head = handle.readBytesSync(3)
    return head.length === 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff
  } finally {
    handle.close()
  }
}

export async function shrinkOldPicturesOnce(): Promise<void> {
  if (running || (await SecureStore.getItemAsync(DONE_KEY)) === '1') return
  running = true
  try {
    await sleep(START_AFTER_MS)
    for (const entry of pictureFolder().list()) {
      // Left the screen: stop now, carry on next time.
      if (!appIsActive()) return
      if (!(entry instanceof File) || !entry.name.endsWith('.jpg')) continue
      try {
        if (!isJpeg(entry)) continue // already WebP
        await shrinkOne(entry)
      } catch {
        // A picture that cannot be read or saved again stays as it was.
      }
      await sleep(REST_MS)
    }
    await SecureStore.setItemAsync(DONE_KEY, '1')
  } finally {
    running = false
  }
}

async function shrinkOne(file: File): Promise<void> {
  const before = file.size ?? 0
  if (!file.exists || before === 0) return
  const context = ImageManipulator.manipulate(file.uri)
  let savedUri: string
  try {
    const image = await context.renderAsync()
    try {
      savedUri = (await image.saveAsync({ compress: pictureQuality, format: SaveFormat.WEBP })).uri
    } finally {
      image.release()
    }
  } finally {
    context.release()
  }

  const smaller = new File(savedUri)
  try {
    const after = smaller.size ?? before
    // Replaced only when clearly smaller, and only if the picture was not changed or removed meanwhile.
    if (after > 0 && after < before * KEEP_IF_ABOVE && file.exists && file.size === before) {
      const temporary = new File(Paths.cache, `${file.name}.new`)
      if (temporary.exists) temporary.delete()
      await smaller.copy(temporary)
      await temporary.move(file, { overwrite: true })
    }
  } finally {
    if (smaller.exists) smaller.delete()
  }
}
