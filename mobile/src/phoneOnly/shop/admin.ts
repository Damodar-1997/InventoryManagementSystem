import type {
  BusinessProfile,
  CreateUserRequest,
  InventorySettings,
  MeContext,
  PermissionOverride,
  PermissionView,
  RoleView,
  SalesSettings,
  SaveRoleRequest,
  UpdateBusinessProfileRequest,
  UpdateGstProfileRequest,
  UserDetail,
  UserSummary,
} from '@ims/shared'
import { catalog, effectivePermissions, hashSecret, permissionFeature, phonePermissions } from '@ims/shared/licence'
import { File } from 'expo-file-system'
import type * as SQLite from 'expo-sqlite'
import { uuidv7 } from '../../ids'
import { deleteCacheFile } from '../../storageCleanup'
import { randomBytes } from '../platform'
import { getShopMeta, setShopMeta, shopDatabase } from './db'
import { isEmail } from './emailCode'
import { pictureFile } from './engine/catalog'
import { passwordProblem, ShopError, shopBusiness, type ShopBusiness } from './identity'

/**
 * Users, roles and the business's settings of a phone-only shop, with the server's rules (UserAdminService,
 * RoleAssignmentRules, ADR 0018): nobody gives what they do not have, nobody changes their own access, and the shop
 * always keeps an active Owner. Every change is checked against the signed-in person's permissions here, not only
 * on the screen.
 */

const OWNER_ROLE = 'TENANT_ADMIN'
const CUSTOM_ROLE_PREFIX = 'CUSTOM_'
const USER_NAME = /^[A-Za-z0-9._@-]{3,50}$/

export function requirePermission(actor: MeContext, permission: string): void {
  if (!actor.permissions.includes(permission)) throw new ShopError('You may not do this. Ask the shop owner.')
}

async function audit(db: SQLite.SQLiteDatabase, actor: MeContext, action: string, details?: Record<string, unknown>) {
  await db.runAsync('INSERT INTO audit_log (id, at, user_id, action, details) VALUES (?, ?, ?, ?, ?)', uuidv7(), new Date().toISOString(), actor.user.id, action, details ? JSON.stringify(details) : null)
}

// ---- Permissions ----

const moduleOf = new Map(catalog.features.map((f) => [f.code, f.module]))

/** Every permission a shop user can have, with its department, as the server's /permissions gives them. */
export function permissionViews(features: readonly string[]): PermissionView[] {
  const on = new Set(features)
  return phonePermissions.map((p) => ({
    code: p.code,
    featureCode: p.feature,
    description: p.description,
    featureEnabled: !p.feature || on.has(p.feature),
    department: p.feature ? (moduleOf.get(p.feature) ?? 'General') : 'General',
    isView: p.code.endsWith('.view'),
  }))
}

const featureOn = (code: string, features: readonly string[]) => {
  const feature = permissionFeature(code)
  return !feature || features.includes(feature)
}

/** RoleAssignmentRules.CanGrantAll: every permission that can be used today must be the actor's own. */
function checkCanGrant(codes: readonly string[], actor: MeContext, name: string) {
  const known = new Set(phonePermissions.map((p) => p.code))
  for (const code of codes) if (!known.has(code)) throw new ShopError(`There is no permission ${code}.`)
  const missing = codes.filter((c) => featureOn(c, actor.enabledFeatures) && !actor.permissions.includes(c))
  if (missing.length > 0) throw new ShopError(`You cannot give ${name}: it allows things you may not do yourself.`)
}

// ---- Roles ----

interface RoleRow {
  id: string
  code: string
  name: string
  description: string | null
  is_system: number
  permissions: string
}

const builtInDescription = new Map(catalog.roles.map((r) => [r.code, r.description]))

export async function listRoles(actor: MeContext): Promise<RoleView[]> {
  requirePermission(actor, 'users.view')
  const db = await shopDatabase()
  const rows = await db.getAllAsync<RoleRow & { users: number }>(
    `SELECT r.*, (SELECT COUNT(*) FROM user_roles ur WHERE ur.role_id = r.id) AS users
       FROM roles r WHERE r.archived_at IS NULL ORDER BY r.is_system DESC, r.name`,
  )
  return rows.map((r) => ({
    code: r.code,
    name: r.name,
    description: r.is_system ? (builtInDescription.get(r.code) ?? r.description) : r.description,
    isSystem: r.is_system === 1,
    permissions: (JSON.parse(r.permissions) as string[]).sort(),
    userCount: r.users,
  }))
}

async function checkRole(db: SQLite.SQLiteDatabase, actor: MeContext, request: SaveRoleRequest, editing: RoleRow | null) {
  const name = request.name.trim()
  if (name.length < 2 || name.length > 100) throw new ShopError('Give the role a name of 2 to 100 characters.')
  const description = request.description?.trim() || null
  if (description && description.length > 300) throw new ShopError('The description can have at most 300 characters.')
  const taken = await db.getFirstAsync<{ id: string }>('SELECT id FROM roles WHERE archived_at IS NULL AND name = ? COLLATE NOCASE AND id <> ?', name, editing?.id ?? '')
  if (taken || catalog.roles.some((r) => r.name.toLowerCase() === name.toLowerCase())) throw new ShopError(`There is already a role called ${name}.`)

  const features = actor.enabledFeatures
  const requested = [...new Set(request.permissions.map((c) => c.trim().toLowerCase()).filter(Boolean))]
  // Permissions of parts that are switched off stay as they were: turning a part off never loses settings.
  const existing = editing ? (JSON.parse(editing.permissions) as string[]) : []
  const kept = existing.filter((c) => !featureOn(c, features))
  for (const code of requested) {
    if (!featureOn(code, features) && !kept.includes(code)) throw new ShopError(`${code} belongs to a part of the app your shop does not have.`)
  }
  const codes = [...new Set([...requested, ...kept])].sort()
  if (!codes.some((c) => featureOn(c, features))) throw new ShopError('Choose at least one thing this role may do.')
  checkCanGrant(codes, actor, name)
  return { name, description, codes }
}

export async function createRole(actor: MeContext, request: SaveRoleRequest): Promise<RoleView> {
  requirePermission(actor, 'users.manage')
  const db = await shopDatabase()
  const { name, description, codes } = await checkRole(db, actor, request, null)
  const now = new Date().toISOString()
  const code = CUSTOM_ROLE_PREFIX + uuidv7().replace(/-/g, '').slice(-10).toUpperCase()
  await db.runAsync(
    'INSERT INTO roles (id, code, name, description, is_system, permissions, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?, ?)',
    uuidv7(), code, name, description, JSON.stringify(codes), now, now,
  )
  await audit(db, actor, 'role.created', { code, name, permissions: codes })
  return { code, name, description, isSystem: false, permissions: codes, userCount: 0 }
}

async function findRole(db: SQLite.SQLiteDatabase, code: string): Promise<RoleRow> {
  const role = await db.getFirstAsync<RoleRow>('SELECT * FROM roles WHERE code = ? AND archived_at IS NULL', code)
  if (!role) throw new ShopError('This role was not found.')
  if (role.is_system) throw new ShopError('Built-in roles cannot be changed or deleted. Copy one to make your own role.')
  return role
}

export async function updateRole(actor: MeContext, roleCode: string, request: SaveRoleRequest): Promise<RoleView> {
  requirePermission(actor, 'users.manage')
  const db = await shopDatabase()
  const role = await findRole(db, roleCode)
  const { name, description, codes } = await checkRole(db, actor, request, role)
  await db.runAsync('UPDATE roles SET name = ?, description = ?, permissions = ?, updated_at = ? WHERE id = ?', name, description, JSON.stringify(codes), new Date().toISOString(), role.id)
  await audit(db, actor, 'role.updated', { code: roleCode, name, before: JSON.parse(role.permissions), permissions: codes })
  const users = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM user_roles WHERE role_id = ?', role.id)
  return { code: roleCode, name, description, isSystem: false, permissions: codes, userCount: users?.n ?? 0 }
}

export async function deleteRole(actor: MeContext, roleCode: string): Promise<void> {
  requirePermission(actor, 'users.manage')
  const db = await shopDatabase()
  const role = await findRole(db, roleCode)
  const holders = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM user_roles WHERE role_id = ?', role.id)
  if (holders && holders.n > 0) throw new ShopError(`${holders.n} user(s) have this role. Give them another role first.`)
  // Kept, not removed: the audit log names it.
  await db.runAsync('UPDATE roles SET archived_at = ? WHERE id = ?', new Date().toISOString(), role.id)
  await audit(db, actor, 'role.deleted', { code: roleCode, name: role.name })
}

// ---- Users ----

interface UserRow {
  id: string
  user_name: string
  full_name: string
  is_active: number
  must_change_password: number
  locked_until: string | null
  last_sign_in_at: string | null
  created_at: string
  email: string | null
  photo_id: string | null
}

/** An e-mail typed by the owner (ADR 0030): empty is none; otherwise it must look like an address. */
function cleanEmail(value: string | null | undefined): string | null {
  const email = (value ?? '').trim().toLowerCase()
  if (!email) return null
  if (!isEmail(email)) throw new ShopError('Check the e-mail address.')
  return email
}

async function rolesOf(db: SQLite.SQLiteDatabase, userId: string) {
  return db.getAllAsync<{ code: string; permissions: string }>(
    'SELECT r.code, r.permissions FROM roles r JOIN user_roles ur ON ur.role_id = r.id WHERE ur.user_id = ? AND r.archived_at IS NULL ORDER BY r.name',
    userId,
  )
}

function summaryOf(row: UserRow, roles: string[]): UserSummary {
  return {
    id: row.id,
    fullName: row.full_name,
    userName: row.user_name,
    email: row.email ?? null,
    isActive: row.is_active === 1,
    mustChangePassword: row.must_change_password === 1,
    isLockedOut: !!row.locked_until && Date.parse(row.locked_until) > Date.now(),
    roles,
    lastLoginAt: row.last_sign_in_at,
    photoId: row.photo_id ?? null,
  }
}

export async function listUsers(actor: MeContext): Promise<UserSummary[]> {
  requirePermission(actor, 'users.view')
  const db = await shopDatabase()
  const rows = await db.getAllAsync<UserRow>('SELECT * FROM users ORDER BY is_active DESC, full_name')
  const links = await db.getAllAsync<{ user_id: string; code: string }>('SELECT ur.user_id, r.code FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE r.archived_at IS NULL')
  return rows.map((row) => summaryOf(row, links.filter((l) => l.user_id === row.id).map((l) => l.code)))
}

export async function getUser(actor: MeContext, userId: string): Promise<UserDetail> {
  if (actor.user.id !== userId) requirePermission(actor, 'users.view')
  const db = await shopDatabase()
  const row = await db.getFirstAsync<UserRow>('SELECT * FROM users WHERE id = ?', userId)
  if (!row) throw new ShopError('This user was not found.')
  const roles = await rolesOf(db, userId)
  const overrides = await db.getAllAsync<{ code: string; is_granted: number }>('SELECT code, is_granted FROM user_permissions WHERE user_id = ? ORDER BY code', userId)
  const overrideList: PermissionOverride[] = overrides.map((o) => ({ code: o.code, isGranted: o.is_granted === 1 }))
  const branch = actor.defaultBranchId
  return {
    ...summaryOf(row, roles.map((r) => r.code)),
    phone: null,
    defaultBranchId: branch,
    overrides: overrideList,
    branchIds: branch ? [branch] : [],
    effectivePermissions: effectivePermissions(roles.flatMap((r) => JSON.parse(r.permissions) as string[]), overrideList, actor.enabledFeatures),
    createdAt: row.created_at,
  }
}

/** The role rows for codes, each checked: it exists and the actor may give it. */
async function rolesToGive(db: SQLite.SQLiteDatabase, actor: MeContext, codes: readonly string[]) {
  const unique = [...new Set(codes)]
  if (unique.length === 0) throw new ShopError('Give the user at least one role.')
  const rows: RoleRow[] = []
  for (const code of unique) {
    const role = await db.getFirstAsync<RoleRow>('SELECT * FROM roles WHERE code = ? AND archived_at IS NULL', code)
    if (!role) throw new ShopError('This role was not found.')
    checkCanGrant(JSON.parse(role.permissions) as string[], actor, role.name)
    rows.push(role)
  }
  return rows
}

async function activeOwnersExcept(db: SQLite.SQLiteDatabase, userId: string): Promise<number> {
  const row = await db.getFirstAsync<{ n: number }>(
    `SELECT COUNT(DISTINCT u.id) AS n FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
      WHERE r.code = ? AND u.is_active = 1 AND u.id <> ?`,
    OWNER_ROLE, userId,
  )
  return row?.n ?? 0
}

const isOwnerRole = (roles: readonly { code: string }[]) => roles.some((r) => r.code === OWNER_ROLE)

function notSelf(actor: MeContext, userId: string) {
  if (actor.user.id === userId) throw new ShopError('You cannot change your own roles, permissions or status.')
}

/** The person who set up the shop: the recovery code resets their password, so they always stay an active Owner. */
async function isShopOwner(userId: string) {
  return (await getShopMeta<string>('ownerUserId')) === userId
}

export async function createUser(actor: MeContext, request: CreateUserRequest): Promise<UserDetail> {
  requirePermission(actor, 'users.manage')
  const fullName = request.fullName.trim()
  const userName = request.userName.trim()
  if (fullName.length < 2 || fullName.length > 200) throw new ShopError('Enter the person’s full name.')
  if (!USER_NAME.test(userName)) throw new ShopError('A user name has 3 to 50 letters, numbers, dots, dashes or @, with no spaces.')
  const problem = passwordProblem(request.temporaryPassword)
  if (problem) throw new ShopError(problem)
  const email = cleanEmail(request.email)
  const db = await shopDatabase()
  if (await db.getFirstAsync('SELECT id FROM users WHERE user_name = ?', userName)) throw new ShopError(`The user name ${userName} is taken.`)
  const roles = await rolesToGive(db, actor, request.roles)

  const id = uuidv7()
  const now = new Date().toISOString()
  const hash = await hashSecret(request.temporaryPassword, randomBytes)
  await db.withExclusiveTransactionAsync(async (txn) => {
    await txn.runAsync(
      'INSERT INTO users (id, user_name, full_name, password_hash, must_change_password, email, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?)',
      id, userName, fullName, hash, email, now, now,
    )
    for (const role of roles) await txn.runAsync('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', id, role.id)
    await audit(txn, actor, 'user.created', { userName, roles: roles.map((r) => r.code) })
  })
  return getUser(actor, id)
}

export async function setUserRoles(actor: MeContext, userId: string, codes: readonly string[]): Promise<UserDetail> {
  requirePermission(actor, 'users.manage')
  notSelf(actor, userId)
  const db = await shopDatabase()
  const roles = await rolesToGive(db, actor, codes)
  const before = await rolesOf(db, userId)
  if (isOwnerRole(before) && !isOwnerRole(roles)) {
    if (await isShopOwner(userId)) throw new ShopError('The person who set up the shop always stays an Owner.')
    if ((await activeOwnersExcept(db, userId)) < 1) throw new ShopError('The shop must keep at least one active Owner.')
  }
  await db.withExclusiveTransactionAsync(async (txn) => {
    await txn.runAsync('DELETE FROM user_roles WHERE user_id = ?', userId)
    for (const role of roles) await txn.runAsync('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', userId, role.id)
    await txn.runAsync('UPDATE users SET updated_at = ? WHERE id = ?', new Date().toISOString(), userId)
    await audit(txn, actor, 'user.roles_changed', { userId, before: before.map((r) => r.code), roles: roles.map((r) => r.code) })
  })
  return getUser(actor, userId)
}

/** Extra permissions given or taken away for one person. Giving needs the permission; taking away is always allowed. */
export async function setUserOverrides(actor: MeContext, userId: string, overrides: readonly PermissionOverride[]): Promise<UserDetail> {
  requirePermission(actor, 'users.manage')
  notSelf(actor, userId)
  const known = new Set(phonePermissions.map((p) => p.code))
  for (const o of overrides) {
    if (!known.has(o.code)) throw new ShopError(`There is no permission ${o.code}.`)
    if (o.isGranted && !actor.permissions.includes(o.code)) throw new ShopError(`You cannot give ${o.code}: you may not do it yourself.`)
  }
  const db = await shopDatabase()
  await db.withExclusiveTransactionAsync(async (txn) => {
    await txn.runAsync('DELETE FROM user_permissions WHERE user_id = ?', userId)
    for (const o of overrides) await txn.runAsync('INSERT INTO user_permissions (user_id, code, is_granted) VALUES (?, ?, ?)', userId, o.code, o.isGranted ? 1 : 0)
    await audit(txn, actor, 'user.permissions_changed', { userId, overrides })
  })
  return getUser(actor, userId)
}

export async function setUserActive(actor: MeContext, userId: string, active: boolean): Promise<UserDetail> {
  requirePermission(actor, 'users.manage')
  notSelf(actor, userId)
  const db = await shopDatabase()
  if (!active) {
    if (await isShopOwner(userId)) throw new ShopError('The person who set up the shop cannot be switched off.')
    if (isOwnerRole(await rolesOf(db, userId)) && (await activeOwnersExcept(db, userId)) < 1) throw new ShopError('The shop must keep at least one active Owner.')
  }
  await db.runAsync('UPDATE users SET is_active = ?, updated_at = ? WHERE id = ?', active ? 1 : 0, new Date().toISOString(), userId)
  await audit(db, actor, active ? 'user.activated' : 'user.deactivated', { userId })
  return getUser(actor, userId)
}

/**
 * A person's e-mail (ADR 0030), for Forgot password codes and the welcome e-mail. Anyone who manages users may set it
 * for others; everyone may set their own.
 */
export async function setUserEmail(actor: MeContext, userId: string, value: string | null): Promise<UserDetail> {
  if (actor.user.id !== userId) requirePermission(actor, 'users.manage')
  const email = cleanEmail(value)
  const db = await shopDatabase()
  await db.runAsync('UPDATE users SET email = ?, updated_at = ? WHERE id = ?', email, new Date().toISOString(), userId)
  await audit(db, actor, 'user.email_changed', { userId, hasEmail: email !== null })
  return getUser(actor, userId)
}

/**
 * A person's profile picture (already made small on the phone, pictures.ts), or null to take it away. Anyone may change
 * their own; changing someone else's needs users.manage. Kept in the shop's picture folder, so backups, packages and
 * syncs carry it like a product picture.
 */
export async function setUserPhoto(actor: MeContext, userId: string, sourceUri: string | null): Promise<UserDetail> {
  if (actor.user.id !== userId) requirePermission(actor, 'users.manage')
  const db = await shopDatabase()
  const row = await db.getFirstAsync<{ photo_id: string | null }>('SELECT photo_id FROM users WHERE id = ?', userId)
  if (!row) throw new ShopError('This user was not found.')
  let photoId: string | null = null
  if (sourceUri) {
    photoId = uuidv7()
    await new File(sourceUri).copy(pictureFile(photoId))
    deleteCacheFile(sourceUri)
  }
  await db.runAsync('UPDATE users SET photo_id = ?, updated_at = ? WHERE id = ?', photoId, new Date().toISOString(), userId)
  if (row.photo_id) {
    try {
      const old = pictureFile(row.photo_id)
      if (old.exists) old.delete()
    } catch {
      // An old picture left behind takes a little room and nothing else.
    }
  }
  await audit(db, actor, photoId ? 'user.photo_changed' : 'user.photo_removed', { userId })
  return getUser(actor, userId)
}

/** A temporary password: the person must choose their own at the next sign-in. Also unlocks them. */
export async function resetUserPassword(actor: MeContext, userId: string, temporaryPassword: string): Promise<void> {
  requirePermission(actor, 'users.manage')
  notSelf(actor, userId)
  const problem = passwordProblem(temporaryPassword)
  if (problem) throw new ShopError(problem)
  const db = await shopDatabase()
  await db.runAsync(
    'UPDATE users SET password_hash = ?, must_change_password = 1, failed_sign_ins = 0, locked_until = NULL, updated_at = ? WHERE id = ?',
    await hashSecret(temporaryPassword, randomBytes), new Date().toISOString(), userId,
  )
  await audit(db, actor, 'user.password_reset', { userId })
}

export async function unlockUser(actor: MeContext, userId: string): Promise<void> {
  requirePermission(actor, 'users.manage')
  const db = await shopDatabase()
  await db.runAsync('UPDATE users SET failed_sign_ins = 0, locked_until = NULL WHERE id = ?', userId)
  await audit(db, actor, 'user.unlocked', { userId })
}

// ---- The business and its settings ----

interface ShopExtras {
  addressLine2: string | null
  email: string | null
  pan: string | null
  fiscalYearStartMonth: number
}

async function extras(): Promise<ShopExtras> {
  return (await getShopMeta<ShopExtras>('businessExtras')) ?? { addressLine2: null, email: null, pan: null, fiscalYearStartMonth: 4 }
}

function profileOf(b: ShopBusiness, x: ShopExtras): BusinessProfile {
  return {
    legalName: b.legalName,
    displayName: b.displayName,
    addressLine1: b.addressLine1,
    addressLine2: x.addressLine2,
    city: b.city,
    postalCode: b.postalCode,
    phone: b.phone,
    email: x.email,
    timeZone: b.timeZone,
    currencyCode: b.currencyCode,
    fiscalYearStartMonth: x.fiscalYearStartMonth,
    gstScheme: b.gstScheme,
    gstin: b.gstin,
    pan: x.pan,
    stateCode: b.stateCode,
    logoId: null,
  }
}

async function requireBusiness(): Promise<ShopBusiness> {
  const business = await shopBusiness()
  if (!business) throw new ShopError('This shop is not set up.')
  return business
}

export async function businessProfile(actor: MeContext): Promise<BusinessProfile> {
  requirePermission(actor, 'settings.view')
  return profileOf(await requireBusiness(), await extras())
}

const clean = (text: string | null | undefined, max: number) => {
  const value = text?.trim() || null
  if (value && value.length > max) throw new ShopError(`Use at most ${max} characters.`)
  return value
}

export async function updateBusinessProfile(actor: MeContext, request: UpdateBusinessProfileRequest): Promise<BusinessProfile> {
  requirePermission(actor, 'settings.manage')
  const business = await requireBusiness()
  const legalName = clean(request.legalName, 200)
  const displayName = clean(request.displayName, 200)
  if (!legalName || !displayName) throw new ShopError('Enter the shop’s name and legal name.')
  const phone = clean(request.phone, 20)
  if (phone && !/^[0-9+\-\s]{6,20}$/.test(phone)) throw new ShopError('Enter a valid phone number.')
  const email = clean(request.email, 200)
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ShopError('Enter a valid e-mail address.')
  const postalCode = clean(request.postalCode, 10)
  if (postalCode && !/^[1-9][0-9]{5}$/.test(postalCode)) throw new ShopError('A PIN code has 6 digits.')
  const month = request.fiscalYearStartMonth ?? 4
  if (!Number.isInteger(month) || month < 1 || month > 12) throw new ShopError('Choose a month from 1 to 12.')

  const next: ShopBusiness = { ...business, legalName, displayName, addressLine1: clean(request.addressLine1, 200), city: clean(request.city, 100), postalCode, phone }
  const x: ShopExtras = { ...(await extras()), addressLine2: clean(request.addressLine2, 200), email, fiscalYearStartMonth: month }
  const db = await shopDatabase()
  await db.withExclusiveTransactionAsync(async (txn) => {
    await setShopMeta('business', next, txn)
    await setShopMeta('businessExtras', x, txn)
    await audit(txn, actor, 'settings.business_updated', { displayName })
  })
  return profileOf(next, x)
}

const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/
const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/

export async function updateGstProfile(actor: MeContext, request: UpdateGstProfileRequest): Promise<BusinessProfile> {
  requirePermission(actor, 'gst.settings.manage')
  const business = await requireBusiness()
  const gstin = request.gstin?.trim().toUpperCase() || null
  const pan = request.pan?.trim().toUpperCase() || null
  const stateCode = request.stateCode?.trim() || null
  if (request.gstScheme !== 'unregistered' && !gstin) throw new ShopError('A GST-registered shop needs its GSTIN.')
  if (gstin && !GSTIN.test(gstin)) throw new ShopError('This GSTIN is not valid. It has 15 letters and numbers.')
  if (pan && !PAN.test(pan)) throw new ShopError('This PAN is not valid. It has 10 letters and numbers.')
  if (gstin && stateCode && gstin.slice(0, 2) !== stateCode) throw new ShopError('The GSTIN’s first two numbers must be the state code.')
  const next: ShopBusiness = { ...business, gstScheme: request.gstScheme, gstin, stateCode: stateCode ?? gstin?.slice(0, 2) ?? null }
  const x: ShopExtras = { ...(await extras()), pan: pan ?? (gstin ? gstin.slice(2, 12) : null) }
  const db = await shopDatabase()
  await db.withExclusiveTransactionAsync(async (txn) => {
    await setShopMeta('business', next, txn)
    await setShopMeta('businessExtras', x, txn)
    await audit(txn, actor, 'settings.gst_updated', { gstScheme: next.gstScheme, gstin })
  })
  return profileOf(next, x)
}

export const DEFAULT_SALES_SETTINGS: SalesSettings = { roundOff: true, discountLimitPercent: 10, allowPriceEdit: false, upiId: null, upiPayeeName: null, whatsAppFooter: null }

export async function salesSettings(): Promise<SalesSettings> {
  return { ...DEFAULT_SALES_SETTINGS, ...(await getShopMeta<SalesSettings>('salesSettings')) }
}

const UPI_ID = /^[A-Za-z0-9.\-_]{2,256}@[A-Za-z]{2,64}$/

export async function updateSalesSettings(actor: MeContext, request: SalesSettings): Promise<SalesSettings> {
  requirePermission(actor, 'settings.manage')
  const limit = Number(request.discountLimitPercent)
  if (!Number.isFinite(limit) || limit < 0 || limit > 100) throw new ShopError('The discount limit is a percent from 0 to 100.')
  const upiId = request.upiId?.trim() || null
  if (upiId && !UPI_ID.test(upiId)) throw new ShopError('This UPI ID is not valid, e.g. shop@okhdfcbank.')
  const next: SalesSettings = {
    roundOff: !!request.roundOff,
    discountLimitPercent: Math.round(limit * 100) / 100,
    allowPriceEdit: !!request.allowPriceEdit,
    upiId,
    upiPayeeName: clean(request.upiPayeeName, 100),
    whatsAppFooter: clean(request.whatsAppFooter, 300),
  }
  const db = await shopDatabase()
  await setShopMeta('salesSettings', next, db)
  await audit(db, actor, 'settings.sales_updated', { ...next })
  return next
}

export async function inventorySettings(): Promise<InventorySettings> {
  return { allowNegativeStock: false, ...(await getShopMeta<InventorySettings>('inventorySettings')) }
}

export async function updateInventorySettings(actor: MeContext, request: InventorySettings): Promise<InventorySettings> {
  requirePermission(actor, 'settings.manage')
  const next = { allowNegativeStock: !!request.allowNegativeStock }
  const db = await shopDatabase()
  await setShopMeta('inventorySettings', next, db)
  await audit(db, actor, 'settings.inventory_updated', next)
  return next
}
