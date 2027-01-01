import type { BusinessType, MeContext } from '@ims/shared'
import {
  catalog,
  checkResetCode,
  dummySecretHash,
  effectivePermissions,
  groupCode,
  hashNeedsUpgrade,
  hashSecret,
  LicenceError,
  newRecoveryCode,
  normalizeCode,
  verifySecret,
  phoneRolePermissions,
  viewOnlyPermissions,
} from '@ims/shared/licence'
import * as SecureStore from 'expo-secure-store'
import type * as SQLite from 'expo-sqlite'
import { uuidv7 } from '../../ids'
import { randomBytes } from '../platform'
import { getShopMeta, setShopMeta, shopDatabase } from './db'
import { checkInNow, phoneCode, savedActivationCode } from './licence'

/**
 * The shop's business, users and sign-in, all on the phone (design 10 §4.2–4.3, §4.6). Passwords are kept only as
 * scrypt hashes. Permissions follow the server's rules and catalogue (catalog.json).
 */

export interface ShopBusiness {
  id: string
  code: string
  displayName: string
  legalName: string
  gstScheme: 'unregistered' | 'regular' | 'composition'
  gstin: string | null
  stateCode: string | null
  addressLine1: string | null
  city: string | null
  postalCode: string | null
  phone: string | null
  currencyCode: string
  timeZone: string
  createdAt: string
}

export interface ShopPlace {
  id: string
  code: string
  name: string
}

export const MIN_PASSWORD = 8
const MAX_FAILED = 5
const LOCK_MINUTES = 5
const SESSION_KEY = 'ims.shop.session'

export class ShopError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ShopError'
  }
}

export function passwordProblem(password: string): string | null {
  return password.length < MIN_PASSWORD ? `Use at least ${MIN_PASSWORD} characters.` : null
}

export async function shopBusiness(): Promise<ShopBusiness | null> {
  return getShopMeta<ShopBusiness>('business')
}

async function audit(db: SQLite.SQLiteDatabase, action: string, userId: string | null, details?: Record<string, unknown>) {
  await db.runAsync('INSERT INTO audit_log (id, at, user_id, action, details) VALUES (?, ?, ?, ?, ?)', uuidv7(), new Date().toISOString(), userId, action, details ? JSON.stringify(details) : null)
}

// ---- Set-up ----

export interface SetUpInput {
  business: Omit<ShopBusiness, 'id' | 'code' | 'currencyCode' | 'timeZone' | 'createdAt'>
  owner: { fullName: string; userName: string; password: string }
}

/**
 * Makes the business, one branch and one warehouse, the six built-in roles and the Owner, all at once. Returns the
 * recovery code to show once.
 */
export async function setUpShop(input: SetUpInput): Promise<string> {
  if (await shopBusiness()) throw new ShopError('This phone already has a shop.')
  const problem = passwordProblem(input.owner.password)
  if (problem) throw new ShopError(problem)
  const userName = input.owner.userName.trim()
  if (!/^[A-Za-z0-9._@-]{3,50}$/.test(userName)) throw new ShopError('A user name has 3 to 50 letters, numbers, dots, dashes or @, with no spaces.')

  const passwordHash = await hashSecret(input.owner.password, randomBytes)
  const recoveryCode = newRecoveryCode(randomBytes)
  const recoveryHash = await hashSecret(normalizeCode(recoveryCode), randomBytes)
  const now = new Date().toISOString()
  const business: ShopBusiness = {
    ...input.business,
    id: uuidv7(),
    code: `P${normalizeCode(await phoneCode())}`,
    currencyCode: 'INR',
    timeZone: 'Asia/Kolkata',
    createdAt: now,
  }
  const branch: ShopPlace = { id: uuidv7(), code: 'MAIN', name: 'Main branch' }
  const warehouse: ShopPlace = { id: uuidv7(), code: 'MAIN', name: 'Main warehouse' }
  const ownerId = uuidv7()

  const db = await shopDatabase()
  await db.withExclusiveTransactionAsync(async (txn) => {
    let ownerRoleId = ''
    for (const role of catalog.roles) {
      const id = uuidv7()
      if (role.code === 'TENANT_ADMIN') ownerRoleId = id
      await txn.runAsync(
        'INSERT INTO roles (id, code, name, description, is_system, permissions, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?)',
        id, role.code, role.name, role.description, JSON.stringify(phoneRolePermissions(role)), now, now,
      )
    }
    await txn.runAsync(
      'INSERT INTO users (id, user_name, full_name, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      ownerId, userName, input.owner.fullName.trim(), passwordHash, now, now,
    )
    await txn.runAsync('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', ownerId, ownerRoleId)
    await setShopMeta('branch', branch, txn)
    await setShopMeta('warehouse', warehouse, txn)
    await setShopMeta('ownerUserId', ownerId, txn)
    await setShopMeta('recoveryHash', recoveryHash, txn)
    await setShopMeta('business', business, txn)
    await audit(txn, 'shop.set_up', ownerId, { business: business.displayName })
  })
  return recoveryCode
}

// ---- Sign-in ----

interface UserRow {
  id: string
  user_name: string
  full_name: string
  password_hash: string
  is_active: number
  must_change_password: number
  language: string | null
  failed_sign_ins: number
  locked_until: string | null
  photo_id?: string | null
}

export interface SignedInUser {
  id: string
  userName: string
  fullName: string
  mustChangePassword: boolean
  language: string | null
}

const toUser = (row: UserRow): SignedInUser => ({
  id: row.id,
  userName: row.user_name,
  fullName: row.full_name,
  mustChangePassword: row.must_change_password === 1,
  language: row.language,
})

export async function signInLocal(userName: string, password: string): Promise<SignedInUser> {
  const user = await checkSignIn(userName, password)
  await SecureStore.setItemAsync(SESSION_KEY, user.id)
  return user
}

/**
 * Checks a user name and password with the shop's rules (lock after wrong passwords, switched-off users). Used for
 * this phone's own sign-in, and on the owner's phone for a live staff phone (design 11 §4), which keeps no passwords.
 */
export async function checkSignIn(userName: string, password: string): Promise<SignedInUser> {
  const db = await shopDatabase()
  const row = await db.getFirstAsync<UserRow>('SELECT * FROM users WHERE user_name = ?', userName.trim())
  const wrong = new ShopError('The user name or password is wrong.')
  if (!row) {
    // The same slow work as a real check, so the answer's speed does not tell which user names exist.
    await verifySecret(password, dummySecretHash())
    throw wrong
  }
  if (row.locked_until && Date.parse(row.locked_until) > Date.now()) throw new ShopError(`Too many wrong passwords. Try again after ${LOCK_MINUTES} minutes.`)
  if (!row.is_active) throw new ShopError('This user is switched off. Ask the shop owner.')

  if (!(await verifySecret(password, row.password_hash))) {
    const failed = row.failed_sign_ins + 1
    const lock = failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 60_000).toISOString() : null
    await db.runAsync('UPDATE users SET failed_sign_ins = ?, locked_until = ? WHERE id = ?', lock ? 0 : failed, lock, row.id)
    await audit(db, 'user.sign_in_failed', row.id)
    throw lock ? new ShopError(`Too many wrong passwords. Try again after ${LOCK_MINUTES} minutes.`) : wrong
  }

  const now = new Date().toISOString()
  const upgraded = hashNeedsUpgrade(row.password_hash) ? await hashSecret(password, randomBytes) : row.password_hash
  await db.runAsync('UPDATE users SET failed_sign_ins = 0, locked_until = NULL, last_sign_in_at = ?, password_hash = ? WHERE id = ?', now, upgraded, row.id)
  await audit(db, 'user.signed_in', row.id)
  return toUser(row)
}

/** A user still allowed to work (for a live staff phone's saved session on the owner's phone). */
export async function activeUser(userId: string): Promise<SignedInUser | null> {
  const row = await (await shopDatabase()).getFirstAsync<UserRow>('SELECT * FROM users WHERE id = ? AND is_active = 1', userId)
  return row ? toUser(row) : null
}

/** The user who stayed signed in on this phone, if they are still active. */
export async function savedSession(): Promise<SignedInUser | null> {
  const id = await SecureStore.getItemAsync(SESSION_KEY)
  if (!id) return null
  const row = await (await shopDatabase()).getFirstAsync<UserRow>('SELECT * FROM users WHERE id = ? AND is_active = 1', id)
  if (!row) await SecureStore.deleteItemAsync(SESSION_KEY)
  return row ? toUser(row) : null
}

export async function signOutLocal(userId: string): Promise<void> {
  await SecureStore.deleteItemAsync(SESSION_KEY)
  await audit(await shopDatabase(), 'user.signed_out', userId)
}

export async function setUserLanguage(userId: string, language: string): Promise<void> {
  await (await shopDatabase()).runAsync('UPDATE users SET language = ?, updated_at = ? WHERE id = ?', language, new Date().toISOString(), userId)
}

/**
 * The same shape the server gives (/me/context), worked out on the phone. A stopped shop keeps only looking. The
 * business type comes from the host's licence (ADR 0032).
 */
export async function localContext(userId: string, features: readonly string[], stopped: boolean, businessType: BusinessType = 'general'): Promise<MeContext> {
  const db = await shopDatabase()
  const row = await db.getFirstAsync<UserRow>('SELECT * FROM users WHERE id = ?', userId)
  const business = await shopBusiness()
  const branch = await getShopMeta<ShopPlace>('branch')
  if (!row || !business || !branch) throw new ShopError('This shop is not set up.')

  const roles = await db.getAllAsync<{ permissions: string }>(
    'SELECT r.permissions FROM roles r JOIN user_roles ur ON ur.role_id = r.id WHERE ur.user_id = ? AND r.archived_at IS NULL',
    userId,
  )
  const overrides = await db.getAllAsync<{ code: string; is_granted: number }>('SELECT code, is_granted FROM user_permissions WHERE user_id = ?', userId)
  const permissions = effectivePermissions(
    roles.flatMap((r) => JSON.parse(r.permissions) as string[]),
    overrides.map((o) => ({ code: o.code, isGranted: o.is_granted === 1 })),
    features,
  )
  return {
    user: { id: row.id, fullName: row.full_name, userName: row.user_name, email: null, isPlatformAdmin: false, twoFactorEnabled: false, language: row.language ?? undefined, photoId: row.photo_id ?? null },
    tenant: {
      id: business.id,
      code: business.code,
      displayName: business.displayName,
      legalName: business.legalName,
      gstScheme: business.gstScheme,
      stateCode: business.stateCode,
      currencyCode: business.currencyCode,
      timeZone: business.timeZone,
      businessType,
    },
    branches: [{ id: branch.id, code: branch.code, name: branch.name, isDefault: true }],
    defaultBranchId: branch.id,
    enabledFeatures: [...features],
    permissions: stopped ? viewOnlyPermissions(permissions) : permissions,
    contextVersion: 1,
  }
}

// ---- Passwords ----

async function setPassword(db: SQLite.SQLiteDatabase, userId: string, password: string, mustChange: boolean) {
  const problem = passwordProblem(password)
  if (problem) throw new ShopError(problem)
  await db.runAsync(
    'UPDATE users SET password_hash = ?, must_change_password = ?, failed_sign_ins = 0, locked_until = NULL, updated_at = ? WHERE id = ?',
    await hashSecret(password, randomBytes), mustChange ? 1 : 0, new Date().toISOString(), userId,
  )
}

export async function changeOwnPassword(userId: string, current: string, next: string): Promise<void> {
  const db = await shopDatabase()
  const row = await db.getFirstAsync<UserRow>('SELECT * FROM users WHERE id = ?', userId)
  if (!row || !(await verifySecret(current, row.password_hash))) throw new ShopError('The current password is wrong.')
  if (current === next) throw new ShopError('Choose a password different from the current one.')
  await setPassword(db, userId, next, false)
  await audit(db, 'user.password_changed', userId)
}

async function ownerId(): Promise<string> {
  const id = await getShopMeta<string>('ownerUserId')
  if (!id) throw new ShopError('This shop is not set up.')
  return id
}

export async function ownerUserName(): Promise<string | null> {
  const id = await getShopMeta<string>('ownerUserId')
  if (!id) return null
  const row = await (await shopDatabase()).getFirstAsync<{ user_name: string }>('SELECT user_name FROM users WHERE id = ?', id)
  return row?.user_name ?? null
}

/** Works without internet. The recovery code is used up: a new one is returned, to be written down again. */
export async function resetOwnerWithRecoveryCode(recoveryCode: string, newPassword: string): Promise<string> {
  const db = await shopDatabase()
  const stored = await getShopMeta<string>('recoveryHash')
  if (!stored || !(await verifySecret(normalizeCode(recoveryCode), stored))) throw new ShopError('The recovery code is wrong.')
  const id = await ownerId()
  await setPassword(db, id, newPassword, false)
  const next = newRecoveryCode(randomBytes)
  await setShopMeta('recoveryHash', await hashSecret(normalizeCode(next), randomBytes))
  await db.runAsync('UPDATE users SET is_active = 1 WHERE id = ?', id)
  await audit(db, 'owner.password_reset', id, { by: 'recovery_code' })
  return next
}

/** Needs internet: the code is checked against a fresh licence entry. Each code works once. */
export async function resetOwnerWithHostCode(resetCode: string, newPassword: string): Promise<void> {
  const problem = passwordProblem(newPassword)
  if (problem) throw new ShopError(problem)
  const code = await savedActivationCode()
  if (!code) throw new ShopError('This phone is not activated.')
  const memory = await checkInNow()
  if (!memory.entry) throw new ShopError('This shop’s licence was not found. Ask the app owner.')
  const used = (await getShopMeta<string[]>('usedResetCodes')) ?? []
  let hash: string
  try {
    hash = checkResetCode(memory.entry, code, resetCode, used, new Date())
  } catch (error) {
    throw new ShopError(error instanceof LicenceError ? error.message : 'The reset code could not be checked.')
  }
  const db = await shopDatabase()
  const id = await ownerId()
  await setPassword(db, id, newPassword, false)
  await db.runAsync('UPDATE users SET is_active = 1 WHERE id = ?', id)
  await setShopMeta('usedResetCodes', [...used, hash])
  await audit(db, 'owner.password_reset', id, { by: 'host_code' })
}

export function formatRecoveryCode(code: string): string {
  return groupCode(code, 4)
}
