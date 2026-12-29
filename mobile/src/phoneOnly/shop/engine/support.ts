import type { MeContext, PagedResult } from '@ims/shared'
import type * as SQLite from 'expo-sqlite'
import { uuidv7 } from '../../../ids'

/**
 * Shared parts of the shop engine: errors in the server's shape (RFC 9457 problem details with the same codes), money
 * in paise, the document numbers (INV/26-27/0001) and the product search. Ported from the server so a bill made on the
 * phone looks and adds up exactly like one made on the website.
 */

export class Problem extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
    readonly errors?: Record<string, string[]>,
    readonly extra?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'Problem'
  }
}

export const invalid = (field: string, message: string) => new Problem(400, message, 'validation_failed', { [field]: [message] })
export const notFound = (what: string) => new Problem(404, `${what} was not found.`, 'not_found')
export const rule = (code: string, message: string, extra?: Record<string, unknown>) => new Problem(422, message, code, undefined, extra)
export const conflict = (code: string, message: string, extra?: Record<string, unknown>) => new Problem(409, message, code, undefined, extra)

/**
 * The phone a request comes from (design 11 §6). The owner's main phone (id null) sees and changes everything; a live
 * phone (its requests run on the main phone) or a sync phone (its own copy) sees only its own bills and may not change
 * products, categories or settings.
 */
export interface RequestPhone {
  kind: 'main' | 'live' | 'sync'
  /** null on the main phone: rows made there have no phone id. */
  id: string | null
  /** A sync phone's own number series, like S01 (design 11 §5.3). */
  series: string | null
}

export const MAIN_PHONE: RequestPhone = { kind: 'main', id: null, series: null }

export interface Ctx {
  actor: MeContext
  db: SQLite.SQLiteDatabase
  /** The shop's one warehouse and branch. */
  warehouse: { id: string; code: string; name: string }
  branch: { id: string; code: string; name: string }
  phone: RequestPhone
}

export const onMainPhone = (ctx: Ctx) => ctx.phone.kind === 'main'

/** Refuses on a staff phone: products, categories and settings are changed on the owner's phone (design 11 §6). */
export function mainPhoneOnly(ctx: Ctx, what = 'this'): void {
  if (!onMainPhone(ctx)) throw new Problem(403, 'Change this on the owner’s phone.', 'owner_phone_only', undefined, { what })
}

/**
 * The SQL that keeps a staff phone to its own rows (bills, payments, ledger lines): nothing on the main phone.
 * `column` is the table's phone_id column, with its alias if any.
 */
export function ownPhoneRows(ctx: Ctx, column = 'phone_id'): { sql: string; args: string[] } {
  if (onMainPhone(ctx)) return { sql: '', args: [] }
  return { sql: ` AND ${column} = ?`, args: [ctx.phone.id ?? ''] }
}

export const has = (ctx: Ctx, permission: string) => ctx.actor.permissions.includes(permission)
export const featureOn = (ctx: Ctx, feature: string) => ctx.actor.enabledFeatures.includes(feature)

/** The server's endpoint gate: the feature must be on and the user must have the permission. */
export function need(ctx: Ctx, access: { feature?: string; permission?: string; anyOf?: string[] }): void {
  if (access.feature && !featureOn(ctx, access.feature)) throw new Problem(403, 'This part of the app is not switched on for your shop.', 'feature_disabled')
  if (access.permission && !has(ctx, access.permission)) throw new Problem(403, 'You may not do this. Ask the shop owner.', 'permission_denied', undefined, { permission: access.permission })
  if (access.anyOf && !access.anyOf.some((p) => has(ctx, p))) throw new Problem(403, 'You may not do this. Ask the shop owner.', 'permission_denied')
}

// ---- Money and quantities ----

export const toPaise = (rupees: number) => Math.round(rupees * 100)
export const toRupees = (paise: number) => paise / 100
export const round = (value: number, places: number) => {
  const f = 10 ** places
  return Math.sign(value) * Math.round(Math.abs(value) * f) / f
}
/** True when the number has at most this many decimals. */
export const decimalsOk = (value: number, places: number) => Math.abs(round(value, places) - value) < 1e-9

export function money(value: unknown, field: string, label: string, { allowZero = true } = {}): number {
  const n = Number(value)
  if (value === null || value === undefined || value === '' || !Number.isFinite(n)) throw invalid(field, `Enter ${label}.`)
  if (n < 0 || (!allowZero && n === 0)) throw invalid(field, `${label[0]!.toUpperCase()}${label.slice(1)} must be more than 0.`)
  if (!decimalsOk(n, 2)) throw invalid(field, `Use at most 2 decimals for ${label}.`)
  return n
}

// ---- Dates ----

/** The phone's local date, yyyy-mm-dd. A phone-only shop works in its own time zone. */
export function localDate(at: Date = new Date()): string {
  const y = at.getFullYear()
  const m = String(at.getMonth() + 1).padStart(2, '0')
  const d = String(at.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** The local date of a saved time stamp. */
export const dateOf = (iso: string) => localDate(new Date(iso))

/** The Indian financial year a date falls in, e.g. 2026 for 2026-04-01 … 2027-03-31 (DocumentSequence). */
export function fiscalYear(date: string): number {
  const [y, m] = date.split('-').map(Number) as [number, number]
  return m >= 4 ? y : y - 1
}

export const fiscalLabel = (fy: number) => `${String(fy % 100).padStart(2, '0')}-${String((fy + 1) % 100).padStart(2, '0')}`

/**
 * The next number of a series for the financial year: INV/26-27/0001. A sync phone has its own series (design 11 §5.3):
 * its bills are S01/26-27/0001, receipts S01R/…, stock records S01A/…, so numbers never clash when phones sync.
 */
export async function nextNumber(db: SQLite.SQLiteDatabase, code: string, date: string, series: string | null = null): Promise<string> {
  const own = series ? (code === 'INV' ? series : `${series}${code.charAt(0)}`) : code
  const prefix = `${own}/${fiscalLabel(fiscalYear(date))}/`
  await db.runAsync('INSERT INTO sequences (key, last) VALUES (?, 1) ON CONFLICT (key) DO UPDATE SET last = last + 1', prefix)
  const row = await db.getFirstAsync<{ last: number }>('SELECT last FROM sequences WHERE key = ?', prefix)
  return `${prefix}${String(row?.last ?? 1).padStart(4, '0')}`
}

// ---- Lists ----

export function paging(params: URLSearchParams, max = 100) {
  const page = Math.max(1, Math.floor(Number(params.get('page')) || 1))
  const pageSize = Math.min(max, Math.max(1, Math.floor(Number(params.get('pageSize')) || 25)))
  return { page, pageSize, offset: (page - 1) * pageSize }
}

export const paged = <T>(items: T[], page: number, pageSize: number, totalCount: number): PagedResult<T> => ({ items, page, pageSize, totalCount }) as PagedResult<T>

/** The words of a search: lower case, distinct, at most 8 (ProductSearch). */
export function searchWords(q: string | null): string[] {
  if (!q) return []
  return [...new Set(q.toLowerCase().split(/\s+/).filter(Boolean))].slice(0, 8)
}

/** LIKE pattern for a word, with %, _ and \ taken literally. */
export const likeWord = (word: string) => `%${word.replace(/[\\%_]/g, (c) => `\\${c}`)}%`

export const searchText = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' ').toLowerCase()

export async function audit(ctx: Ctx, action: string, details?: Record<string, unknown>, db: SQLite.SQLiteDatabase = ctx.db): Promise<void> {
  await db.runAsync('INSERT INTO audit_log (id, at, user_id, action, details) VALUES (?, ?, ?, ?, ?)', uuidv7(), new Date().toISOString(), ctx.actor.user.id, action, details ? JSON.stringify(details) : null)
}

export const text = (value: unknown, field: string, max: number, label: string): string | null => {
  if (value === null || value === undefined) return null
  const clean = String(value).trim()
  if (!clean) return null
  if (clean.length > max) throw invalid(field, `${label} can have at most ${max} characters.`)
  return clean
}

export const userNames = async (db: SQLite.SQLiteDatabase): Promise<Map<string, string>> =>
  new Map((await db.getAllAsync<{ id: string; full_name: string }>('SELECT id, full_name FROM users')).map((u) => [u.id, u.full_name]))
