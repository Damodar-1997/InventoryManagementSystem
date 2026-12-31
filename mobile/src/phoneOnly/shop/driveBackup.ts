import { hashSecret, lockWithPassword, verifySecret } from '@ims/shared/licence'
import * as Network from 'expo-network'
import * as SecureStore from 'expo-secure-store'
import { randomBytes } from '../platform'
import { backupProblem, DRIVE_PASSWORD_KEY, isOwner, openBackup, pictureIds, readShopTables, replaceShopData, type BackupFile } from './backup'
import { getShopMeta, setShopMeta, shopDatabase } from './db'
import { deleteDriveFile, driveFolder, findDriveFiles, readDriveBytes, readDriveText, saveDriveFile, signInToGoogle, signOutOfGoogle, signedInToGoogle, googleClientId, googleEmail } from './drive'
import { pictureFile } from './engine/catalog'
import { localDate } from './engine/support'
import { ShopError, shopBusiness } from './identity'
import { syncRole } from './phones/role'

/**
 * The automatic backup to the owner's own Google Drive (ADR 0027). The shop stays on the phone and works offline; a
 * while after a change (the owner chooses how long), and when the app is closed, a locked copy of the whole shop goes
 * to the folder "SIMS backups". One file per day (the day's file is replaced), the last days are kept, older ones are
 * deleted. Product pictures go once, as separate files. Only the owner's main phone does this.
 */

export type DriveEvery = 1 | 5 | 15 | 30 | 60 | 0
export const DRIVE_EVERY: DriveEvery[] = [1, 5, 15, 30, 60, 0]
export const DRIVE_KEEP_DAYS = [3, 7, 14, 30] as const

export interface DriveSettings {
  on: boolean
  email: string
  /** Minutes after a change; 0 = only when the owner taps "Back up now". */
  every: DriveEvery
  keepDays: number
  wifiOnly: boolean
}

interface DriveState {
  lastCopyAt: string | null
  lastError: string | null
  lastTryAt: string | null
  /** The change mark the last copy was made at (see changeMark). */
  copiedMark: string | null
  day: string | null
  fileId: string | null
  folderId: string | null
  picturesFolderId: string | null
  /** Picture ids already in Drive. */
  pictures: string[]
}

export interface DriveStatus {
  ready: boolean
  mainPhone: boolean
  signedIn: boolean
  settings: DriveSettings
  lastCopyAt: string | null
  lastError: string | null
  /** True while changes wait for the next copy. */
  waiting: boolean
}

const DEFAULTS: DriveSettings = { on: false, email: '', every: 1, keepDays: 7, wifiOnly: false }
const EMPTY: DriveState = { lastCopyAt: null, lastError: null, lastTryAt: null, copiedMark: null, day: null, fileId: null, folderId: null, picturesFolderId: null, pictures: [] }

export async function driveSettings(): Promise<DriveSettings> {
  return { ...DEFAULTS, ...((await getShopMeta<Partial<DriveSettings>>('driveBackup')) ?? {}) }
}

async function driveState(): Promise<DriveState> {
  return { ...EMPTY, ...((await getShopMeta<Partial<DriveState>>('driveState')) ?? {}) }
}

async function saveState(change: Partial<DriveState>): Promise<DriveState> {
  const next = { ...(await driveState()), ...change }
  await setShopMeta('driveState', next)
  notify()
  return next
}

// ---- Listeners (the Backup screen shows the latest state) ----

const listeners = new Set<() => void>()
export function onDriveChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
function notify() {
  for (const listener of listeners) listener()
}

/**
 * A mark that changes with every change of the shop's data: the change log (bills, products, customers, stock…) only
 * counts up, and the audit log records settings and people. Read again after a restart, so a copy that was due is
 * not forgotten.
 */
async function changeMark(): Promise<string> {
  const db = await shopDatabase()
  const row = await db.getFirstAsync<{ s: number | null; a: number | null }>(
    "SELECT (SELECT seq FROM sqlite_sequence WHERE name = 'sync_log') AS s, (SELECT MAX(rowid) FROM audit_log) AS a",
  )
  return `${row?.s ?? 0}:${row?.a ?? 0}`
}

async function isMainPhone(): Promise<boolean> {
  return !(await syncRole())
}

export async function driveStatus(): Promise<DriveStatus> {
  const [settings, state, signedIn, mainPhone] = await Promise.all([driveSettings(), driveState(), signedInToGoogle(), isMainPhone()])
  const waiting = settings.on && (await changeMark()) !== state.copiedMark
  return { ready: !!googleClientId(), mainPhone, signedIn, settings, lastCopyAt: state.lastCopyAt, lastError: state.lastError, waiting }
}

async function checkOwner(userId: string): Promise<void> {
  if (!(await isOwner(userId))) throw new ShopError('Only the shop owner can change the backup.')
  if (!(await isMainPhone())) throw new ShopError('Google Drive backup is turned on on the owner’s main phone.')
}

/** Checks the backup password; the first time it becomes the backup password. */
async function keepBackupPassword(password: string): Promise<void> {
  const problem = backupProblem(password)
  if (problem) throw new ShopError(problem)
  const stored = await getShopMeta<string>('backupPasswordHash')
  if (stored && !(await verifySecret(password, stored))) throw new ShopError('This is not the backup password.')
  if (!stored) await setShopMeta('backupPasswordHash', await hashSecret(password, randomBytes))
  await SecureStore.setItemAsync(DRIVE_PASSWORD_KEY, password)
}

/** Signs in to Google, keeps the backup password on this phone and makes the first copy. */
export async function connectDrive(userId: string, password: string): Promise<void> {
  await checkOwner(userId)
  const problem = backupProblem(password)
  if (problem) throw new ShopError(problem)
  const stored = await getShopMeta<string>('backupPasswordHash')
  if (stored && !(await verifySecret(password, stored))) throw new ShopError('This is not the backup password.')
  const email = await signInToGoogle()
  await keepBackupPassword(password)
  await setShopMeta('driveBackup', { ...(await driveSettings()), on: true, email })
  await saveState({ lastError: null })
  await scheduleDriveTask()
  await backUpToDriveNow()
}

export async function updateDriveSettings(userId: string, change: Partial<Pick<DriveSettings, 'every' | 'keepDays' | 'wifiOnly'>>): Promise<void> {
  await checkOwner(userId)
  await setShopMeta('driveBackup', { ...(await driveSettings()), ...change })
  notify()
  await scheduleDriveTask()
}

/** Stops the automatic copy and signs out of Google on this phone. The copies in Drive stay. */
export async function disconnectDrive(userId: string): Promise<void> {
  await checkOwner(userId)
  await setShopMeta('driveBackup', { ...(await driveSettings()), on: false, email: '' })
  await SecureStore.deleteItemAsync(DRIVE_PASSWORD_KEY)
  await signOutOfGoogle()
  await saveState({ ...EMPTY })
  await scheduleDriveTask()
}

// ---- Making a copy ----

let running: Promise<void> | null = null

/** Makes a copy now (the button, and the automatic copy). A second call while one runs waits for it. */
export function backUpToDriveNow(): Promise<void> {
  running ??= copyToDrive().finally(() => {
    running = null
  })
  return running
}

async function copyToDrive(): Promise<void> {
  const settings = await driveSettings()
  if (!settings.on) throw new ShopError('Google Drive backup is off.')
  await saveState({ lastTryAt: new Date().toISOString() })
  try {
    const password = await SecureStore.getItemAsync(DRIVE_PASSWORD_KEY)
    if (!password) throw new ShopError('Connect Google Drive again: the backup password is missing on this phone.')
    if (settings.wifiOnly) {
      const network = await Network.getNetworkStateAsync()
      if (network.type !== Network.NetworkStateType.WIFI) throw new ShopError('Waiting for Wi-Fi (mobile data is off for the backup).')
    }
    const business = await shopBusiness()
    if (!business) throw new ShopError('This shop is not set up.')
    const shop = business.code
    // The mark is read first: a change made while the copy is sent is copied the next time.
    const mark = await changeMark()
    let state = await driveState()

    const folderId = state.folderId ?? (await driveFolder('SIMS backups', { sims: 'folder' }))
    const picturesFolderId = state.picturesFolderId ?? (await driveFolder('Product pictures', { sims: 'pictures', shop }, folderId))
    state = await saveState({ folderId, picturesFolderId })

    // Pictures go once, as their own files.
    const sent = new Set(state.pictures)
    const ids = await pictureIds()
    let newPictures = 0
    for (const imageId of ids) {
      if (sent.has(imageId)) continue
      await saveDriveFile({
        name: `${imageId}.jpg`,
        folderId: picturesFolderId,
        appProperties: { sims: 'picture', shop, image: imageId },
        mimeType: 'image/jpeg',
        content: await pictureFile(imageId).base64(),
        base64: true,
      })
      sent.add(imageId)
      if (++newPictures % 10 === 0) await saveState({ pictures: [...sent] })
    }
    if (newPictures) state = await saveState({ pictures: [...sent] })

    const createdAt = new Date().toISOString()
    const backup: BackupFile = {
      format: 'ims-shop-backup',
      version: 1,
      createdAt,
      shop: { code: shop, name: business.displayName },
      tables: await readShopTables(),
      pictures: {},
      drivePictures: ids,
    }
    const locked = await lockWithPassword(JSON.stringify(backup), password, randomBytes)
    const day = localDate()
    const name = `shop-backup-${shop}-${day}.imsbackup`
    const file = { name, mimeType: 'application/octet-stream', content: locked }
    let fileId: string | null = state.day === day ? state.fileId : null
    if (fileId) {
      try {
        await saveDriveFile({ ...file, id: fileId })
      } catch (error) {
        // The day's file was deleted in Drive: a new one is made.
        if (!(error instanceof ShopError && /not found/.test(error.message))) throw error
        fileId = null
      }
    }
    const newDay = !fileId
    if (!fileId) fileId = await saveDriveFile({ ...file, folderId, appProperties: { sims: 'backup', shop, day, shopName: business.displayName.slice(0, 60) } })

    await saveState({ lastCopyAt: createdAt, lastError: null, copiedMark: mark, day, fileId })
    await setShopMeta('lastBackupAt', createdAt)
    if (newDay) await removeOldCopies(shop, settings.keepDays)
  } catch (error) {
    const message = error instanceof ShopError ? error.message : 'The copy to Google Drive did not work. It is tried again later.'
    await saveState({ lastError: message })
    throw error instanceof ShopError ? error : new ShopError(message)
  }
}

/** Keeps the newest `keepDays` daily files of this shop and deletes the older ones. */
async function removeOldCopies(shop: string, keepDays: number): Promise<void> {
  const files = await findDriveFiles({ sims: 'backup', shop })
  const byDay = files.sort((a, b) => (b.appProperties?.day ?? '').localeCompare(a.appProperties?.day ?? ''))
  for (const old of byDay.slice(Math.max(1, keepDays))) await deleteDriveFile(old.id)
}

// ---- When to copy ----

let changedSince: number | null = null

/**
 * Called every minute while the app is open ('tick'), when it goes to the background ('background') and by the
 * phone's background task ('task'). Copies when the shop changed and the chosen time has passed since the change.
 * Never throws: a failed copy is shown on the Backup screen and tried again later.
 */
export async function backUpIfDue(trigger: 'tick' | 'background' | 'task'): Promise<void> {
  try {
    const settings = await driveSettings()
    if (!settings.on || settings.every === 0 || running) return
    const state = await driveState()
    if ((await changeMark()) === state.copiedMark) {
      changedSince = null
      return
    }
    const now = Date.now()
    const wait = settings.every * 60_000
    changedSince ??= now
    // After a failed try, wait the chosen time again (at least a minute) before the next one.
    const lastTry = state.lastTryAt ? Date.parse(state.lastTryAt) : 0
    if (state.lastError && now - lastTry < Math.max(wait, 60_000)) return
    if (trigger === 'tick' && now - changedSince < wait) return
    await backUpToDriveNow()
    changedSince = null
  } catch {
    // Shown on the Backup screen (lastError).
  }
}

let scheduleDriveTaskHook: ((every: number) => Promise<void>) | null = null
/** driveTask.ts registers the phone's background task here (it must be defined when the app starts). */
export function setDriveTaskScheduler(hook: (every: number) => Promise<void>) {
  scheduleDriveTaskHook = hook
}
async function scheduleDriveTask(): Promise<void> {
  const settings = await driveSettings()
  await scheduleDriveTaskHook?.(settings.on ? settings.every : 0)
}

// ---- Restore from Google Drive (a new phone) ----

export interface DriveBackupFile {
  id: string
  shop: string
  shopName: string
  day: string
  savedAt: string
}

/** Signs in to Google (if needed) and lists the daily copies in this Google account, newest first. */
export async function listDriveBackups(): Promise<DriveBackupFile[]> {
  if (!(await signedInToGoogle())) await signInToGoogle()
  const files = await findDriveFiles({ sims: 'backup' })
  return files
    .map((f) => ({ id: f.id, shop: f.appProperties?.shop ?? '', shopName: f.appProperties?.shopName ?? f.name, day: f.appProperties?.day ?? '', savedAt: f.modifiedTime }))
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt))
}

export async function openDriveBackup(fileId: string, password: string): Promise<BackupFile> {
  return openBackup(await readDriveText(fileId), password)
}

/**
 * Replaces everything on this phone with a Drive copy and its pictures, then turns the automatic copy on with the same
 * Google account and backup password.
 */
export async function restoreDriveBackup(backup: BackupFile, password: string): Promise<void> {
  const wanted = new Set(backup.drivePictures ?? [])
  const pictures: Record<string, Uint8Array> = {}
  if (wanted.size) {
    const files = await findDriveFiles({ sims: 'picture', shop: backup.shop.code })
    for (const f of files) {
      const imageId = f.appProperties?.image
      if (imageId && wanted.has(imageId) && !pictures[imageId]) pictures[imageId] = await readDriveBytes(f.id)
    }
  }
  await replaceShopData(backup.tables, pictures)
  await setShopMeta('backupPasswordHash', await hashSecret(password, randomBytes))
  await SecureStore.setItemAsync(DRIVE_PASSWORD_KEY, password)
  await setShopMeta('driveState', { ...EMPTY, pictures: Object.keys(pictures) })
  let email = ''
  try {
    email = await googleEmail()
  } catch {
    // Shown again after the next copy.
  }
  await setShopMeta('driveBackup', { ...(await driveSettings()), on: true, email })
  await scheduleDriveTask()
  notify()
}
