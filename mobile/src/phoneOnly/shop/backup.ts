import { hashNeedsUpgrade, hashSecret, lockWithPassword, unlockWithPassword, verifySecret } from '@ims/shared/licence'
import { File, Paths } from 'expo-file-system'
import * as SecureStore from 'expo-secure-store'
import * as Sharing from 'expo-sharing'
import { uuidv7 } from '../../ids'
import { randomBytes } from '../platform'
import { getShopMeta, setShopMeta, shopDatabase } from './db'
import { pictureFile } from './engine/catalog'
import { localDate } from './engine/support'
import { ShopError, shopBusiness } from './identity'

/**
 * The shop's backup (design 10 §4.7): every table and every product picture in one file, locked with the backup
 * password (scrypt + XChaCha20-Poly1305), so a lost or broken phone does not lose the shop. The file is shared from
 * the phone (Drive, WhatsApp to yourself, e-mail…); nothing is sent anywhere by the app.
 */

const FORMAT = 'ims-shop-backup'
const VERSION = 1
const MIN_BACKUP_PASSWORD = 8
/** The home screen reminds the owner after this many days without a backup. */
export const BACKUP_REMINDER_DAYS = 3

/** Parents before children, so a restore can insert in this order and delete in the reverse. */
const TABLES = [
  'meta', 'users', 'roles', 'user_roles', 'user_permissions', 'audit_log', 'categories', 'units', 'products', 'barcodes', 'stock', 'stock_movements',
  'adjustments', 'sequences', 'payment_methods', 'customers', 'customer_ledger', 'invoices', 'invoice_lines', 'payments', 'payment_allocations',
  // Staff phones (design 11): their keys and bill series must survive a restore.
  'phones',
] as const

/** Meta keys that belong to this phone, not to the shop: they are kept on restore. */
const PHONE_ONLY_META = new Set(['lastBackupAt', 'backupPasswordHash', 'driveBackup', 'driveState', 'emailCode'])

/** The backup password kept on the owner's phone for the automatic Google Drive copy (ADR 0027). */
export const DRIVE_PASSWORD_KEY = 'ims.shop.drive.password'

export interface BackupFile {
  format: typeof FORMAT
  version: number
  createdAt: string
  shop: { code: string; name: string }
  tables: Record<string, Record<string, unknown>[]>
  pictures: Record<string, string>
  /** Google Drive copies (ADR 0027): the pictures are separate files in Drive, sent once; these are their ids. */
  drivePictures?: string[]
}

export async function hasBackupPassword(): Promise<boolean> {
  return (await getShopMeta<string>('backupPasswordHash')) !== null
}

export async function lastBackupAt(): Promise<string | null> {
  return getShopMeta<string>('lastBackupAt')
}

export function backupProblem(password: string): string | null {
  return password.length < MIN_BACKUP_PASSWORD ? `Use at least ${MIN_BACKUP_PASSWORD} characters.` : null
}

/** Only the Owner (Tenant Admin) makes or restores backups: a backup holds everything. Allowed also when stopped. */
export async function isOwner(userId: string): Promise<boolean> {
  const row = await (await shopDatabase()).getFirstAsync("SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ? AND r.code = 'TENANT_ADMIN'", userId)
  return !!row
}

/** Every table of the shop, without this phone's own meta keys (for the backup and the shop package). */
export async function readShopTables(): Promise<Record<string, Record<string, unknown>[]>> {
  const db = await shopDatabase()
  const tables: Record<string, Record<string, unknown>[]> = {}
  for (const table of TABLES) {
    const rows = await db.getAllAsync<Record<string, unknown>>(`SELECT * FROM ${table}`)
    tables[table] = table === 'meta' ? rows.filter((r) => !PHONE_ONLY_META.has(String(r.key))) : rows
  }
  return tables
}

/** The ids of the product pictures and profile pictures that are on this phone. */
export async function pictureIds(): Promise<string[]> {
  const images = await (await shopDatabase()).getAllAsync<{ image_id: string }>(
    'SELECT image_id FROM products WHERE image_id IS NOT NULL UNION SELECT photo_id FROM users WHERE photo_id IS NOT NULL',
  )
  return images.map((i) => i.image_id).filter((id) => pictureFile(id).exists)
}

/** The first backup sets the backup password; later backups must use the same one. */
export async function makeBackup(userId: string, password: string): Promise<{ fileName: string; shared: boolean }> {
  if (!(await isOwner(userId))) throw new ShopError('Only the shop owner can make a backup.')
  const problem = backupProblem(password)
  if (problem) throw new ShopError(problem)
  const stored = await getShopMeta<string>('backupPasswordHash')
  if (stored && !(await verifySecret(password, stored))) throw new ShopError('This is not the backup password.')

  const db = await shopDatabase()
  const business = await shopBusiness()
  if (!business) throw new ShopError('This shop is not set up.')
  const tables = await readShopTables()
  const pictures: Record<string, string> = {}
  for (const imageId of await pictureIds()) pictures[imageId] = await pictureFile(imageId).base64()

  const backup: BackupFile = { format: FORMAT, version: VERSION, createdAt: new Date().toISOString(), shop: { code: business.code, name: business.displayName }, tables, pictures }
  const locked = await lockWithPassword(JSON.stringify(backup), password, randomBytes)
  const fileName = `shop-backup-${business.code}-${localDate()}.imsbackup`
  const file = new File(Paths.cache, fileName)
  if (file.exists) file.delete()
  file.create()
  await file.write(locked)

  // The first backup sets the password; an older (slow scrypt) hash is made again with the fast PBKDF2.
  if (!stored || hashNeedsUpgrade(stored)) await setShopMeta('backupPasswordHash', await hashSecret(password, randomBytes))
  await setShopMeta('lastBackupAt', backup.createdAt)
  await db.runAsync("INSERT INTO audit_log (id, at, user_id, action, details) VALUES (?, ?, ?, 'shop.backup_made', ?)", uuidv7(), backup.createdAt, userId, JSON.stringify({ fileName }))

  let shared = false
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(file.uri, { mimeType: 'application/octet-stream', dialogTitle: 'Save the shop backup', UTI: 'public.data' })
    shared = true
  }
  return { fileName, shared }
}

/** Changes the backup password (the current one is needed). Old backup files keep their old password. */
export async function changeBackupPassword(userId: string, current: string, next: string): Promise<void> {
  if (!(await isOwner(userId))) throw new ShopError('Only the shop owner can change the backup password.')
  const stored = await getShopMeta<string>('backupPasswordHash')
  if (stored && !(await verifySecret(current, stored))) throw new ShopError('This is not the backup password.')
  const problem = backupProblem(next)
  if (problem) throw new ShopError(problem)
  await setShopMeta('backupPasswordHash', await hashSecret(next, randomBytes))
  // The automatic Google Drive copy locks with the new password from now on.
  if (await SecureStore.getItemAsync(DRIVE_PASSWORD_KEY)) await SecureStore.setItemAsync(DRIVE_PASSWORD_KEY, next)
}

export interface PickedBackup {
  text: string
  name: string
}

/** Lets the person choose a backup file on the phone; null when they cancel. */
export async function pickBackupFile(): Promise<PickedBackup | null> {
  const picked = await File.pickFileAsync({ mimeTypes: ['*/*'] })
  if (picked.canceled) return null
  return { text: await picked.result.text(), name: picked.result.name }
}

/** Opens a backup with its password, to show what it holds before restoring. */
export async function openBackup(text: string, password: string): Promise<BackupFile> {
  let json: string
  try {
    json = await unlockWithPassword(text.trim(), password)
  } catch {
    throw new ShopError('The backup password is wrong, or this is not a shop backup file.')
  }
  const backup = JSON.parse(json) as BackupFile
  if (backup.format !== FORMAT || typeof backup.tables !== 'object') throw new ShopError('This is not a shop backup file.')
  if (backup.version > VERSION) throw new ShopError('This backup was made by a newer app. Update this app first.')
  return backup
}

export function backupSummary(backup: BackupFile) {
  const count = (table: string) => backup.tables[table]?.length ?? 0
  return { shopName: backup.shop.name, createdAt: backup.createdAt, products: count('products'), bills: count('invoices'), customers: count('customers'), users: count('users') }
}

/**
 * Replaces everything on this phone with the backup: all tables in one transaction, then the pictures. Everybody signs
 * in again afterwards (with the passwords of the backup). The licence stays this phone's own.
 */
export async function restoreBackup(backup: BackupFile): Promise<void> {
  await replaceShopData(backup.tables, backup.pictures ?? {})
}

/**
 * Replaces every table with the given rows in one transaction, then writes the pictures (base64 text or bytes). Used by
 * the backup restore and the shop package import. Everybody signs in again afterwards.
 */
export async function replaceShopData(tables: Record<string, Record<string, unknown>[]>, pictures: Record<string, string | Uint8Array>): Promise<void> {
  const db = await shopDatabase()
  const columns = new Map<string, Set<string>>()
  for (const table of TABLES) {
    const info = await db.getAllAsync<{ name: string }>(`PRAGMA table_info(${table})`)
    columns.set(table, new Set(info.map((c) => c.name)))
  }
  const keep = await db.getAllAsync<{ key: string; value: string }>(`SELECT key, value FROM meta WHERE key IN (${[...PHONE_ONLY_META].map(() => '?').join(', ')})`, ...PHONE_ONLY_META)

  await db.withExclusiveTransactionAsync(async (txn) => {
    for (const table of [...TABLES].reverse()) await txn.runAsync(`DELETE FROM ${table}`)
    for (const table of TABLES) {
      const allowed = columns.get(table)!
      for (const row of tables[table] ?? []) {
        if (table === 'meta' && PHONE_ONLY_META.has(String(row.key))) continue
        const names = Object.keys(row).filter((name) => allowed.has(name))
        if (names.length === 0) continue
        await txn.runAsync(`INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, ...names.map((n) => row[n] as string | number | null))
      }
    }
    for (const row of keep) await txn.runAsync('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', row.key, row.value)
    // This phone's change log starts again, so every sync phone gets everything once at its next sync.
    await txn.runAsync('UPDATE phones SET sent_upto = 0')
  })

  for (const [imageId, picture] of Object.entries(pictures)) {
    if (!/^[0-9a-f-]{36}$/i.test(imageId)) continue
    const file = pictureFile(imageId)
    if (file.exists) file.delete()
    file.create()
    if (typeof picture === 'string') await file.write(picture, { encoding: 'base64' })
    else await file.write(picture)
  }
  await SecureStore.deleteItemAsync('ims.shop.session')
}
