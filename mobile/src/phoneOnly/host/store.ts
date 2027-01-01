import {
  catalog,
  findPhoneCode,
  hashNeedsUpgrade,
  hashSecret,
  LicenceError,
  lockWithPassword,
  MAX_PHONES,
  newActivationCode,
  newResetCode,
  normalizeCode,
  normalizeFeatures,
  publicKeyOf,
  resetCodeHash,
  sealEntry,
  shopFeatures,
  signList,
  unlockWithPassword,
  verifySecret,
  type AppNotice,
  type LicenceEntry,
} from '@ims/shared/licence'
import { businessTypeOf, type BusinessType } from '@ims/shared'
import * as LocalAuthentication from 'expo-local-authentication'
import * as SecureStore from 'expo-secure-store'
import * as SQLite from 'expo-sqlite'
import { uuidv7 } from '../../ids'
import { createBackupGist, createLicenceGist, GistError, listBackupGists, readBackupGist, readLicenceList, writeBackupGist, writeLicenceList } from '../gist'
import { licenceConfig, randomBytes } from '../platform'

/**
 * The app owner's phone (design 10 §5): the shops, the plans, the signing key and the GitHub key. Every change is
 * published to the gist at once; when that fails the list is marked "not published" until Publish now works.
 */

const SECRET_KEY = 'ims.host.signingKey'
const TOKEN_KEY = 'ims.host.githubToken'
const PASSWORD_KEY = 'ims.host.password'
const FINGERPRINT_KEY = 'ims.host.fingerprint'
/** The backup password for the automatic GitHub backup (ADR 0026). None: the GitHub backup is off. */
const BACKUP_PASSWORD_KEY = 'ims.host.backupPassword'
export const MIN_BACKUP_PASSWORD = 10
export const DEFAULT_CHECK_IN_DAYS = 7
const RESET_CODE_DAYS = 3

// ---- Database ----

let opening: Promise<SQLite.SQLiteDatabase> | null = null
/** Version 2: phones allowed per shop (design 11 §7). Version 3: the business type (ADR 0032). */
const SCHEMA_VERSION = 3

function hostDatabase(): Promise<SQLite.SQLiteDatabase> {
  opening ??= (async () => {
    const db = await SQLite.openDatabaseAsync('ims-host.db')
    await db.execAsync('PRAGMA journal_mode = WAL;')
    const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version')
    const version = row?.user_version ?? 0
    if (version < 1) {
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS plans (
          code TEXT PRIMARY KEY NOT NULL,
          name TEXT NOT NULL,
          description TEXT NOT NULL,
          features TEXT NOT NULL,
          is_default INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS shops (
          id TEXT PRIMARY KEY NOT NULL,
          name TEXT NOT NULL,
          contact TEXT,
          phone_code TEXT NOT NULL,
          activation_code TEXT NOT NULL UNIQUE,
          status TEXT NOT NULL,
          check_in_days INTEGER NOT NULL,
          active_until TEXT,
          plan_code TEXT NOT NULL,
          features_on TEXT NOT NULL DEFAULT '[]',
          features_off TEXT NOT NULL DEFAULT '[]',
          reset_codes TEXT NOT NULL DEFAULT '[]',
          message TEXT,
          removed_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        PRAGMA user_version = 1;
      `)
    }
    if (version < 2) {
      await db.execAsync(`
        ALTER TABLE shops ADD COLUMN phones_allowed INTEGER NOT NULL DEFAULT 1;
        PRAGMA user_version = 2;
      `)
    }
    if (version < 3) {
      await db.execAsync(`
        ALTER TABLE shops ADD COLUMN business_type TEXT NOT NULL DEFAULT 'general';
        PRAGMA user_version = ${SCHEMA_VERSION};
      `)
    }
    return db
  })()
  return opening
}

async function getMeta<T>(key: string): Promise<T | null> {
  const row = await (await hostDatabase()).getFirstAsync<{ value: string }>('SELECT value FROM meta WHERE key = ?', key)
  return row ? (JSON.parse(row.value) as T) : null
}

async function setMeta(key: string, value: unknown, db?: SQLite.SQLiteDatabase): Promise<void> {
  await (db ?? (await hostDatabase())).runAsync('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value))
}

// ---- Set-up and unlocking ----

export class HostError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'HostError'
  }
}

export async function hostIsSetUp(): Promise<boolean> {
  return !!(await SecureStore.getItemAsync(SECRET_KEY)) && !!(await getMeta<string>('gistId'))
}

export interface HostKeys {
  publicKey: string
  gistId: string
}

export async function hostKeys(): Promise<HostKeys> {
  const secret = await SecureStore.getItemAsync(SECRET_KEY)
  const gistId = await getMeta<string>('gistId')
  if (!secret || !gistId) throw new HostError('This phone is not set up as the app owner.')
  return { publicKey: publicKeyOf(secret), gistId }
}

/**
 * The owner values this app was built with (app.json), when it has them. A new set-up makes a new key and a new list,
 * which shops on this build cannot read: that is what `keysMatchApp` warns about.
 */
export function builtInKeys(): HostKeys | null {
  return licenceConfig()
}

/** False when this phone's owner key or list is not the one this app was built with (shops cannot see its changes). */
export async function keysMatchApp(): Promise<boolean> {
  const built = builtInKeys()
  if (!built || !(await hostIsSetUp())) return true
  const mine = await hostKeys()
  return mine.publicKey.toLowerCase() === built.publicKey.toLowerCase() && mine.gistId.toLowerCase() === built.gistId.toLowerCase()
}

async function seedPlans(db: SQLite.SQLiteDatabase) {
  const now = new Date().toISOString()
  for (const plan of catalog.plans) {
    await db.runAsync(
      'INSERT OR IGNORE INTO plans (code, name, description, features, is_default, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      plan.code, plan.name, plan.description, JSON.stringify(normalizeFeatures(plan.features)), plan.isDefault ? 1 : 0, now,
    )
  }
}

/**
 * The first set-up: saves the host password, makes the secret gist with an empty signed list, then keeps the keys.
 * Nothing is saved when GitHub refuses, so the set-up can simply be tried again. With a backup password the first
 * locked copy goes to GitHub at once; if that fails, the set-up still stands and More shows the problem.
 */
export async function setUpHost(password: string, githubToken: string, secretKey: string, backupPassword?: string): Promise<HostKeys> {
  if (backupPassword !== undefined && backupPassword.length < MIN_BACKUP_PASSWORD) throw new HostError(`Use at least ${MIN_BACKUP_PASSWORD} characters.`)
  const token = githubToken.trim()
  const empty = signList({ format: 1, sequence: 0, issuedAt: new Date().toISOString(), app: null, shops: {} }, secretKey)
  const gistId = await createLicenceGist(token, empty)
  await SecureStore.setItemAsync(SECRET_KEY, secretKey)
  await SecureStore.setItemAsync(TOKEN_KEY, token)
  await SecureStore.setItemAsync(PASSWORD_KEY, await hashSecret(password, randomBytes))
  const db = await hostDatabase()
  await setMeta('gistId', gistId, db)
  await setMeta('sequence', 0, db)
  await setMeta('defaultCheckInDays', DEFAULT_CHECK_IN_DAYS, db)
  await seedPlans(db)
  if (backupPassword) {
    await SecureStore.setItemAsync(BACKUP_PASSWORD_KEY, backupPassword)
    await backUpToGithubQuietly()
  }
  return { publicKey: publicKeyOf(secretKey), gistId }
}

export async function unlockHost(password: string): Promise<boolean> {
  const stored = await SecureStore.getItemAsync(PASSWORD_KEY)
  if (!stored || !(await verifySecret(password, stored))) return false
  // An older (slow scrypt) hash is made again with the phone's fast PBKDF2, so the next unlock is quick.
  if (hashNeedsUpgrade(stored)) await SecureStore.setItemAsync(PASSWORD_KEY, await hashSecret(password, randomBytes))
  return true
}

export async function hostFingerprintOn(): Promise<boolean> {
  return (await SecureStore.getItemAsync(FINGERPRINT_KEY)) === '1'
}

export async function setHostFingerprint(on: boolean): Promise<void> {
  if (on) await SecureStore.setItemAsync(FINGERPRINT_KEY, '1')
  else await SecureStore.deleteItemAsync(FINGERPRINT_KEY)
}

export async function fingerprintReady(): Promise<boolean> {
  try {
    return (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync())
  } catch {
    return false
  }
}

export async function unlockHostWithFingerprint(): Promise<boolean> {
  if (!(await hostFingerprintOn())) return false
  const result = await LocalAuthentication.authenticateAsync({ promptMessage: 'Open app owner', cancelLabel: 'Use password', disableDeviceFallback: true })
  return result.success
}

export async function changeHostPassword(current: string, next: string): Promise<void> {
  if (!(await unlockHost(current))) throw new HostError('The current password is wrong.')
  await SecureStore.setItemAsync(PASSWORD_KEY, await hashSecret(next, randomBytes))
}

/**
 * A new GitHub key, for one that expired or was deleted (GitHub keys end after 30 days unless set longer). The new key
 * is kept only when a publish with it works, so a wrong key never replaces one that still works.
 */
export async function replaceGithubToken(token: string): Promise<void> {
  const next = token.trim()
  if (!next) throw new HostError('Paste your GitHub key.')
  const before = await SecureStore.getItemAsync(TOKEN_KEY)
  await SecureStore.setItemAsync(TOKEN_KEY, next)
  try {
    await publishNow()
  } catch (error) {
    if (before) await SecureStore.setItemAsync(TOKEN_KEY, before)
    throw error
  }
}

// ---- Plans ----

export interface HostPlan {
  code: string
  name: string
  description: string
  features: string[]
  isDefault: boolean
}

interface PlanRow {
  code: string
  name: string
  description: string
  features: string
  is_default: number
}

const toPlan = (r: PlanRow): HostPlan => ({ code: r.code, name: r.name, description: r.description, features: JSON.parse(r.features) as string[], isDefault: r.is_default === 1 })

export async function listPlans(): Promise<HostPlan[]> {
  const rows = await (await hostDatabase()).getAllAsync<PlanRow>('SELECT * FROM plans ORDER BY is_default DESC, name')
  return rows.map(toPlan)
}

export async function savePlan(plan: HostPlan): Promise<void> {
  const db = await hostDatabase()
  const code = plan.code || plan.name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30)
  if (!code || !plan.name.trim()) throw new HostError('Type the plan’s name.')
  await db.withExclusiveTransactionAsync(async (txn) => {
    if (plan.isDefault) await txn.runAsync('UPDATE plans SET is_default = 0')
    await txn.runAsync(
      `INSERT INTO plans (code, name, description, features, is_default, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (code) DO UPDATE SET name = excluded.name, description = excluded.description, features = excluded.features,
         is_default = excluded.is_default, updated_at = excluded.updated_at`,
      code, plan.name.trim(), plan.description.trim(), JSON.stringify(normalizeFeatures(plan.features)), plan.isDefault ? 1 : 0, new Date().toISOString(),
    )
  })
  await markChanged()
}

// ---- Shops ----

export interface HostShop {
  id: string
  name: string
  contact: string | null
  /** "" when the shop is not locked to a phone yet: its activation code works on any phone (ADR 0025). */
  phoneCode: string
  activationCode: string
  status: 'active' | 'inactive'
  checkInDays: number
  activeUntil: string | null
  planCode: string
  featuresOn: string[]
  featuresOff: string[]
  resetCodes: { hash: string; expiresAt: string }[]
  message: string | null
  /** Phones the shop may use, its owner's phone included (design 11). */
  phonesAllowed: number
  /** Its words and starting units and categories (ADR 0032). */
  businessType: BusinessType
  updatedAt: string
}

interface ShopRow {
  id: string
  name: string
  contact: string | null
  phone_code: string
  activation_code: string
  status: string
  check_in_days: number
  active_until: string | null
  plan_code: string
  features_on: string
  features_off: string
  reset_codes: string
  message: string | null
  phones_allowed: number
  business_type: string | null
  updated_at: string
}

const toShop = (r: ShopRow): HostShop => ({
  id: r.id,
  name: r.name,
  contact: r.contact,
  phoneCode: r.phone_code,
  activationCode: r.activation_code,
  status: r.status === 'inactive' ? 'inactive' : 'active',
  checkInDays: r.check_in_days,
  activeUntil: r.active_until,
  planCode: r.plan_code,
  featuresOn: JSON.parse(r.features_on) as string[],
  featuresOff: JSON.parse(r.features_off) as string[],
  resetCodes: JSON.parse(r.reset_codes) as { hash: string; expiresAt: string }[],
  message: r.message,
  phonesAllowed: r.phones_allowed ?? 1,
  businessType: businessTypeOf(r.business_type),
  updatedAt: r.updated_at,
})

export async function listShops(): Promise<HostShop[]> {
  const rows = await (await hostDatabase()).getAllAsync<ShopRow>('SELECT * FROM shops WHERE removed_at IS NULL ORDER BY name COLLATE NOCASE')
  return rows.map(toShop)
}

export async function getShop(id: string): Promise<HostShop | null> {
  const row = await (await hostDatabase()).getFirstAsync<ShopRow>('SELECT * FROM shops WHERE id = ?', id)
  return row ? toShop(row) : null
}

export async function defaultCheckInDays(): Promise<number> {
  return (await getMeta<number>('defaultCheckInDays')) ?? DEFAULT_CHECK_IN_DAYS
}

export async function setDefaultCheckInDays(days: number): Promise<void> {
  await setMeta('defaultCheckInDays', Math.min(90, Math.max(1, Math.round(days))))
}

export type ShopInput = Omit<HostShop, 'id' | 'activationCode' | 'resetCodes' | 'updatedAt'>

function checkShop(input: ShopInput): void {
  if (!input.name.trim()) throw new HostError('Type the shop’s name.')
  // Empty: not locked to a phone yet (ADR 0025).
  if (input.phoneCode.trim() && !findPhoneCode(input.phoneCode)) throw new HostError('A phone code has 8 letters and numbers, like 7KQ2-M9XD. The shop sees it on its phone, under More → Licence. Or leave it empty.')
  if (!Number.isInteger(input.checkInDays) || input.checkInDays < 1 || input.checkInDays > 90) throw new HostError('Check-in days must be from 1 to 90.')
  if (!Number.isInteger(input.phonesAllowed) || input.phonesAllowed < 1 || input.phonesAllowed > MAX_PHONES) throw new HostError(`Phones allowed must be from 1 to ${MAX_PHONES}.`)
  if (input.activeUntil && (!/^\d{4}-\d{2}-\d{2}$/.test(input.activeUntil) || Number.isNaN(Date.parse(input.activeUntil)))) throw new HostError('Pick the end date from the calendar, or leave it empty.')
}

/** Saves a shop (a new one gets its activation code) and publishes. Returns the shop as saved. */
export async function saveShop(id: string | null, input: ShopInput): Promise<HostShop> {
  checkShop(input)
  const db = await hostDatabase()
  const now = new Date().toISOString()
  const phone = input.phoneCode.trim() ? findPhoneCode(input.phoneCode)! : ''
  const values = [
    input.name.trim(), input.contact?.trim() || null, phone, input.status, input.checkInDays, input.activeUntil || null, input.planCode,
    JSON.stringify(input.featuresOn), JSON.stringify(input.featuresOff), input.message?.trim() || null, input.phonesAllowed,
    businessTypeOf(input.businessType), now,
  ] as const
  let shopId = id
  if (shopId) {
    await db.runAsync(
      `UPDATE shops SET name = ?, contact = ?, phone_code = ?, status = ?, check_in_days = ?, active_until = ?, plan_code = ?,
         features_on = ?, features_off = ?, message = ?, phones_allowed = ?, business_type = ?, updated_at = ? WHERE id = ?`,
      ...values, shopId,
    )
  } else {
    shopId = uuidv7()
    await db.runAsync(
      `INSERT INTO shops (name, contact, phone_code, status, check_in_days, active_until, plan_code, features_on, features_off, message, phones_allowed,
         business_type, updated_at, id, activation_code, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ...values, shopId, normalizeCode(newActivationCode(randomBytes)), now,
    )
  }
  await markChanged()
  return (await getShop(shopId))!
}

/** Removing a shop takes it out of the list: its phone stops at the next check-in. Its row is kept. */
export async function removeShop(id: string): Promise<void> {
  await (await hostDatabase()).runAsync('UPDATE shops SET removed_at = ?, updated_at = ? WHERE id = ?', new Date().toISOString(), new Date().toISOString(), id)
  await markChanged()
}

/** A one-time Owner password reset code, valid for 3 days. Returns the code to share. */
export async function newOwnerResetCode(id: string): Promise<string> {
  const shop = await getShop(id)
  if (!shop) throw new HostError('Shop not found.')
  const code = newResetCode(randomBytes)
  const now = Date.now()
  const codes = [...shop.resetCodes.filter((r) => Date.parse(r.expiresAt) > now), { hash: resetCodeHash(shop.activationCode, code), expiresAt: new Date(now + RESET_CODE_DAYS * 86_400_000).toISOString() }]
  await (await hostDatabase()).runAsync('UPDATE shops SET reset_codes = ?, updated_at = ? WHERE id = ?', JSON.stringify(codes), new Date().toISOString(), id)
  await markChanged()
  return code
}

// ---- App update notice ----

export async function appNotice(): Promise<AppNotice | null> {
  return getMeta<AppNotice>('app')
}

export async function saveAppNotice(notice: AppNotice | null): Promise<void> {
  await setMeta('app', notice)
  await markChanged()
}

// ---- Publishing ----

export interface PublishState {
  /** Changes not yet in the gist. */
  pending: boolean
  lastPublishedAt: string | null
  lastError: string | null
}

const publishListeners = new Set<() => void>()

export function onPublishChange(listener: () => void): () => void {
  publishListeners.add(listener)
  return () => publishListeners.delete(listener)
}

async function markChanged(): Promise<void> {
  await setMeta('pending', true)
  publishListeners.forEach((l) => l())
}

export async function publishState(): Promise<PublishState> {
  return {
    pending: (await getMeta<boolean>('pending')) ?? false,
    lastPublishedAt: await getMeta<string>('lastPublishedAt'),
    lastError: await getMeta<string>('lastPublishError'),
  }
}

function entryOf(shop: HostShop, plans: Map<string, HostPlan>): LicenceEntry {
  const now = Date.now()
  return {
    shopName: shop.name,
    status: shop.status,
    phoneCode: shop.phoneCode,
    checkInDays: shop.checkInDays,
    activeUntil: shop.activeUntil,
    plan: shop.planCode,
    features: shopFeatures(plans.get(shop.planCode)?.features ?? [], shop.featuresOn, shop.featuresOff),
    resetCodes: shop.resetCodes.filter((r) => Date.parse(r.expiresAt) > now),
    message: shop.message,
    phonesAllowed: shop.phonesAllowed,
    businessType: shop.businessType,
  }
}

let publishing: Promise<void> | null = null

/** Builds, signs and writes the whole list (design 10 §5.4). Throws when it could not be written. */
export function publishNow(): Promise<void> {
  publishing ??= (async () => {
    try {
      const secret = await SecureStore.getItemAsync(SECRET_KEY)
      const token = await SecureStore.getItemAsync(TOKEN_KEY)
      const gistId = await getMeta<string>('gistId')
      if (!secret || !token || !gistId) throw new HostError('This phone is not set up as the app owner.')

      // The gist's own sequence counts too: this phone may have been restored from an older backup.
      let current = -1
      try {
        current = (await readLicenceList(gistId, publicKeyOf(secret), token)).sequence
      } catch (error) {
        if (!(error instanceof LicenceError) && !(error instanceof GistError && error.kind === 'not_found')) throw error
      }
      const sequence = Math.max(current, (await getMeta<number>('sequence')) ?? 0) + 1

      const plans = new Map((await listPlans()).map((p) => [p.code, p]))
      const shops: Record<string, string> = {}
      for (const shop of await listShops()) {
        const { lookupId, sealed } = sealEntry(shop.activationCode, entryOf(shop, plans), randomBytes)
        shops[lookupId] = sealed
      }
      const list = signList({ format: 1, sequence, issuedAt: new Date().toISOString(), app: await appNotice(), shops }, secret)
      await writeLicenceList(gistId, token, list)

      await setMeta('sequence', sequence)
      await setMeta('lastPublishedAt', list.issuedAt)
      await setMeta('lastPublishError', null)
      await setMeta('pending', false)
      // Every published change also refreshes the locked copy on GitHub; its failure never fails the publish.
      await backUpToGithubQuietly()
    } catch (error) {
      await setMeta('lastPublishError', error instanceof Error ? error.message : String(error))
      throw error
    } finally {
      publishing = null
      publishListeners.forEach((l) => l())
    }
  })()
  return publishing
}

/** Publishes after a change; a failure is kept and shown on the Shops list, never thrown at the person saving. */
export async function publishQuietly(): Promise<boolean> {
  try {
    await publishNow()
    return true
  } catch {
    return false
  }
}

// ---- Host backup (design 10 §5.6) ----

interface HostBackup {
  kind: 'ims-host-backup'
  version: 1
  madeAt: string
  secretKey: string
  githubToken: string
  meta: Record<string, unknown>
  plans: PlanRow[]
  shops: BackupShopRow[]
}

type BackupShopRow = ShopRow & { removed_at: string | null; created_at: string }

/** Everything the host needs on a new phone, locked with a backup password, as text to share. */
export async function makeHostBackup(password: string): Promise<string> {
  const locked = await lockedBackup(password)
  await setMeta('lastBackupAt', new Date().toISOString())
  return locked
}

async function lockedBackup(password: string): Promise<string> {
  const db = await hostDatabase()
  const backup: HostBackup = {
    kind: 'ims-host-backup',
    version: 1,
    madeAt: new Date().toISOString(),
    secretKey: (await SecureStore.getItemAsync(SECRET_KEY)) ?? '',
    githubToken: (await SecureStore.getItemAsync(TOKEN_KEY)) ?? '',
    meta: Object.fromEntries((await db.getAllAsync<{ key: string; value: string }>('SELECT key, value FROM meta')).map((m) => [m.key, JSON.parse(m.value) as unknown])),
    plans: await db.getAllAsync<PlanRow>('SELECT * FROM plans'),
    shops: await db.getAllAsync<BackupShopRow>('SELECT * FROM shops'),
  }
  return lockWithPassword(JSON.stringify(backup), password, randomBytes)
}

export async function lastHostBackupAt(): Promise<string | null> {
  return getMeta<string>('lastBackupAt')
}

async function openHostBackup(locked: string, backupPassword: string): Promise<HostBackup> {
  const backup = JSON.parse(await unlockWithPassword(locked, backupPassword)) as HostBackup
  if (backup.kind !== 'ims-host-backup' || !/^[0-9a-f]{64}$/.test(backup.secretKey)) throw new HostError('This is not an app owner backup.')
  return backup
}

const BUILT_FOR_OTHER_KEY =
  'This backup has another app owner key than the one this app was built with. Shops with this app could not see your changes. Use From GitHub, or the backup that belongs to this app.'

/**
 * Puts a backup on this phone. Shops made on this phone that the backup does not have are kept (`keepNewShops`), so a
 * shop added after a wrong new set-up still works once the right key is back.
 */
async function applyHostBackup(backup: HostBackup, keepNewShops: boolean): Promise<void> {
  const db = await hostDatabase()
  const extra = keepNewShops ? await db.getAllAsync<BackupShopRow>('SELECT * FROM shops') : []
  const inBackup = new Set(backup.shops.flatMap((s) => [s.id, s.activation_code]))
  const shops = [...backup.shops, ...extra.filter((s) => !inBackup.has(s.id) && !inBackup.has(s.activation_code))]
  await db.withExclusiveTransactionAsync(async (txn) => {
    await txn.runAsync('DELETE FROM meta')
    await txn.runAsync('DELETE FROM plans')
    await txn.runAsync('DELETE FROM shops')
    for (const [key, value] of Object.entries(backup.meta)) await setMeta(key, value, txn)
    for (const p of backup.plans) {
      await txn.runAsync('INSERT INTO plans (code, name, description, features, is_default, updated_at) VALUES (?, ?, ?, ?, ?, ?)', p.code, p.name, p.description, p.features, p.is_default, new Date().toISOString())
    }
    for (const s of shops) {
      await txn.runAsync(
        `INSERT INTO shops (id, name, contact, phone_code, activation_code, status, check_in_days, active_until, plan_code, features_on, features_off,
           reset_codes, message, removed_at, created_at, updated_at, phones_allowed, business_type) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        s.id, s.name, s.contact, s.phone_code, s.activation_code, s.status, s.check_in_days, s.active_until, s.plan_code, s.features_on, s.features_off,
        // A backup made before phones allowed existed has none: only the owner's phone.
        s.reset_codes, s.message, s.removed_at, s.created_at, s.updated_at, s.phones_allowed ?? 1,
        // A backup made before business types existed: general shops.
        businessTypeOf(s.business_type),
      )
    }
  })
  await SecureStore.setItemAsync(SECRET_KEY, backup.secretKey)
  await SecureStore.setItemAsync(TOKEN_KEY, backup.githubToken)
  await setMeta('githubBackupError', null)
  if (extra.length && shops.length > backup.shops.length) await setMeta('pending', true)
}

/** A new host phone from a backup. The host chooses a new password for this phone. */
export async function restoreHostBackup(locked: string, backupPassword: string, newPassword: string): Promise<HostKeys> {
  const backup = await openHostBackup(locked, backupPassword)
  const built = builtInKeys()
  if (built && publicKeyOf(backup.secretKey).toLowerCase() !== built.publicKey.toLowerCase()) throw new HostError(BUILT_FOR_OTHER_KEY)
  await applyHostBackup(backup, false)
  await SecureStore.setItemAsync(PASSWORD_KEY, await hashSecret(newPassword, randomBytes))
  // The GitHub backup starts off after a restore from text: More → Back up host turns it on again.
  await SecureStore.deleteItemAsync(BACKUP_PASSWORD_KEY)
  return hostKeys()
}

// ---- Automatic backup to GitHub (ADR 0026) ----

export interface GithubBackupState {
  on: boolean
  lastSavedAt: string | null
  lastError: string | null
}

export async function githubBackupState(): Promise<GithubBackupState> {
  return {
    on: !!(await SecureStore.getItemAsync(BACKUP_PASSWORD_KEY)),
    lastSavedAt: await getMeta<string>('lastGithubBackupAt'),
    lastError: await getMeta<string>('githubBackupError'),
  }
}

/**
 * Locks the whole host backup with the backup password and writes it to the host's own backup gist (a new one the
 * first time, or when it was deleted on GitHub). Does nothing while the GitHub backup is off. Throws on failure.
 */
async function backUpToGithub(): Promise<void> {
  const password = await SecureStore.getItemAsync(BACKUP_PASSWORD_KEY)
  const token = await SecureStore.getItemAsync(TOKEN_KEY)
  if (!password) return
  if (!token) throw new HostError('This phone is not set up as the app owner.')
  const locked = await lockedBackup(password)
  const { publicKey } = await hostKeys()
  const gistId = await getMeta<string>('backupGistId')
  let written = false
  if (gistId) {
    try {
      await writeBackupGist(gistId, token, locked, publicKey)
      written = true
    } catch (error) {
      if (!(error instanceof GistError && error.kind === 'not_found')) throw error
    }
  }
  if (!written) await setMeta('backupGistId', await createBackupGist(token, locked, publicKey))
  await setMeta('lastGithubBackupAt', new Date().toISOString())
  await setMeta('githubBackupError', null)
}

async function backUpToGithubQuietly(): Promise<void> {
  try {
    await backUpToGithub()
  } catch (error) {
    await setMeta('githubBackupError', error instanceof Error ? error.message : String(error))
  }
}

/** Turns the GitHub backup on, or changes its password, and saves a copy at once. Throws when GitHub refuses. */
export async function turnOnGithubBackup(backupPassword: string): Promise<void> {
  if (backupPassword.length < MIN_BACKUP_PASSWORD) throw new HostError(`Use at least ${MIN_BACKUP_PASSWORD} characters.`)
  const before = await SecureStore.getItemAsync(BACKUP_PASSWORD_KEY)
  await SecureStore.setItemAsync(BACKUP_PASSWORD_KEY, backupPassword)
  try {
    await backUpToGithub()
  } catch (error) {
    // Nothing reached GitHub: keep the old password (or keep it off), so the copy there still opens with it.
    if (before) await SecureStore.setItemAsync(BACKUP_PASSWORD_KEY, before)
    else await SecureStore.deleteItemAsync(BACKUP_PASSWORD_KEY)
    throw error
  }
}

/** Saves a copy now (the "Back up now" button). Throws when it could not be saved. */
export async function backUpToGithubNow(): Promise<void> {
  try {
    await backUpToGithub()
  } catch (error) {
    await setMeta('githubBackupError', error instanceof Error ? error.message : String(error))
    throw error
  }
}

/** Stops the automatic copies. The last copy stays on GitHub; it can be deleted there. */
export async function turnOffGithubBackup(): Promise<void> {
  await SecureStore.deleteItemAsync(BACKUP_PASSWORD_KEY)
  await setMeta('githubBackupError', null)
}

/**
 * The locked copy on GitHub that belongs to this app: the one with the key the app was built with (an app without
 * built-in values takes the newest). Copies whose description names the right key are tried first; older copies are
 * opened to see their key. At most 10 are opened, each takes a moment.
 */
async function findHostBackup(token: string, backupPassword: string): Promise<{ id: string; backup: HostBackup }> {
  const wanted = builtInKeys()?.publicKey.toLowerCase() ?? null
  const gists = await listBackupGists(token)
  if (!gists.length) throw new HostError('No app owner backup was found on this GitHub account. Check that the GitHub key is from the same account.')
  const ordered = wanted
    ? [...gists.filter((g) => g.keyStart === wanted.slice(0, 16)), ...gists.filter((g) => g.keyStart === null)]
    : gists
  let opened = false
  let lastError: unknown = null
  for (const gist of ordered.slice(0, 10)) {
    const locked = await readBackupGist(token, gist.id)
    if (!locked) continue
    let backup: HostBackup
    try {
      backup = await openHostBackup(locked, backupPassword)
    } catch (error) {
      lastError = error
      continue
    }
    opened = true
    if (!wanted || publicKeyOf(backup.secretKey).toLowerCase() === wanted) return { id: gist.id, backup }
  }
  if (opened || !ordered.length) throw new HostError('Your GitHub has app owner backups, but none has the key this app was built with. Use the backup password you had when this app was built, or build a new app with the values in More.')
  throw lastError instanceof Error ? lastError : new HostError('The backup could not be opened.')
}

/**
 * A new or wiped host phone from its locked copy on GitHub: the GitHub key finds it, the backup password opens it.
 * The key typed here is kept (it works now; the one in the copy may have been replaced), and the GitHub backup stays
 * on with the same password and gist.
 */
export async function restoreFromGithub(githubToken: string, backupPassword: string, newPassword: string): Promise<HostKeys> {
  const token = githubToken.trim()
  const found = await findHostBackup(token, backupPassword)
  await applyHostBackup(found.backup, false)
  await SecureStore.setItemAsync(PASSWORD_KEY, await hashSecret(newPassword, randomBytes))
  await SecureStore.setItemAsync(TOKEN_KEY, token)
  await SecureStore.setItemAsync(BACKUP_PASSWORD_KEY, backupPassword)
  await setMeta('backupGistId', found.id)
  return hostKeys()
}

/**
 * Fixes a phone whose owner key is not the one this app was built with (a new set-up after the app was reinstalled):
 * brings back the matching copy from GitHub with the GitHub key already on this phone, keeps this phone's password
 * and any shops added here, then publishes so those shops' codes work.
 */
export async function bringBackAppKey(backupPassword: string): Promise<void> {
  const token = await SecureStore.getItemAsync(TOKEN_KEY)
  if (!token) throw new HostError('This phone is not set up as the app owner.')
  if (!backupPassword) throw new HostError('Type your backup password.')
  const found = await findHostBackup(token, backupPassword)
  await applyHostBackup(found.backup, true)
  await SecureStore.setItemAsync(TOKEN_KEY, token)
  await SecureStore.setItemAsync(BACKUP_PASSWORD_KEY, backupPassword)
  await setMeta('backupGistId', found.id)
  await publishNow()
}
