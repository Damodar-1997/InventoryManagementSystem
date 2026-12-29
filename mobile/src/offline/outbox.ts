import type { DeviceRegistration, SyncOperationResult, SyncOperationType, SyncStatus } from '@ims/shared'
import { database, getMeta, setMeta } from './db'

/**
 * Work made on the phone without internet, waiting to be sent (docs/design/05 §4.2). Each row keeps its client
 * transaction id for ever, so sending it twice is harmless; the server's answer is stored on the row and shown on
 * the Sync screen. Rows are only ever marked, never deleted by the app.
 */

export type OutboxStatus = 'pending' | Exclude<SyncStatus, 'received'>

export interface OutboxRow {
  id: string
  tenantId: string
  userId: string
  seq: number
  operation: SyncOperationType
  payload: Record<string, unknown>
  createdAt: string
  summary: string
  number: string | null
  amount: number | null
  status: OutboxStatus
  result: SyncOperationResult | null
  attempts: number
  lastError: string | null
  updatedAt: string
}

type DbRow = Omit<OutboxRow, 'payload' | 'result' | 'tenantId' | 'userId' | 'createdAt' | 'lastError' | 'updatedAt'> & {
  tenant_id: string
  user_id: string
  payload: string
  result: string | null
  created_at: string
  last_error: string | null
  updated_at: string
}

function fromDb(r: DbRow): OutboxRow {
  return {
    id: r.id,
    tenantId: r.tenant_id,
    userId: r.user_id,
    seq: r.seq,
    operation: r.operation,
    payload: JSON.parse(r.payload) as Record<string, unknown>,
    createdAt: r.created_at,
    summary: r.summary,
    number: r.number,
    amount: r.amount,
    status: r.status,
    result: r.result ? (JSON.parse(r.result) as SyncOperationResult) : null,
    attempts: r.attempts,
    lastError: r.last_error,
    updatedAt: r.updated_at,
  }
}

/** Waiting to be sent, or sent and waiting for a manager. */
export const openStatuses: OutboxStatus[] = ['pending', 'conflict']

export async function enqueue(row: Pick<OutboxRow, 'id' | 'tenantId' | 'userId' | 'operation' | 'payload' | 'summary' | 'number' | 'amount'>): Promise<OutboxRow> {
  const db = await database()
  const now = new Date().toISOString()
  let saved: OutboxRow | null = null
  await db.withExclusiveTransactionAsync(async (txn) => {
    const last = await txn.getFirstAsync<{ seq: number | null }>('SELECT max(seq) AS seq FROM outbox')
    const seq = (last?.seq ?? 0) + 1
    // The same id twice (a double tap) is stored once.
    await txn.runAsync(
      `INSERT OR IGNORE INTO outbox (id, tenant_id, user_id, seq, operation, payload, created_at, summary, number, amount, status, attempts, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?)`,
      row.id,
      row.tenantId,
      row.userId,
      seq,
      row.operation,
      JSON.stringify(row.payload),
      now,
      row.summary,
      row.number,
      row.amount,
      now,
    )
    const stored = await txn.getFirstAsync<DbRow>('SELECT * FROM outbox WHERE id = ?', row.id)
    saved = stored ? fromDb(stored) : null
  })
  return saved!
}

/** The rows this user can send now, oldest first. Work of another user waits until that user signs in. */
export async function pendingRows(tenantId: string, userId: string, limit = 50): Promise<OutboxRow[]> {
  const db = await database()
  const rows = await db.getAllAsync<DbRow>(
    "SELECT * FROM outbox WHERE tenant_id = ? AND user_id = ? AND status = 'pending' ORDER BY seq LIMIT ?",
    tenantId,
    userId,
    limit,
  )
  return rows.map(fromDb)
}

export async function rowsWithStatus(tenantId: string, userId: string, statuses: OutboxStatus[]): Promise<OutboxRow[]> {
  const db = await database()
  const rows = await db.getAllAsync<DbRow>(
    `SELECT * FROM outbox WHERE tenant_id = ? AND user_id = ? AND status IN (${statuses.map(() => '?').join(',')}) ORDER BY seq`,
    tenantId,
    userId,
    ...statuses,
  )
  return rows.map(fromDb)
}

/** The latest rows for the Sync screen (all users of the business on this phone). */
export async function recentRows(tenantId: string, limit = 100): Promise<OutboxRow[]> {
  const db = await database()
  const rows = await db.getAllAsync<DbRow>('SELECT * FROM outbox WHERE tenant_id = ? ORDER BY seq DESC LIMIT ?', tenantId, limit)
  return rows.map(fromDb)
}

export interface OutboxCounts {
  /** Not yet sent by this user. */
  pending: number
  /** Held on the server for a manager. */
  conflict: number
  /** Refused as not valid, or refused by a manager. */
  refused: number
  /** Made by another user of this phone, waiting for them to sign in. */
  otherUsers: number
}

export async function counts(tenantId: string, userId: string): Promise<OutboxCounts> {
  const db = await database()
  const rows = await db.getAllAsync<{ status: OutboxStatus; mine: number; n: number }>(
    `SELECT status, user_id = ? AS mine, count(*) AS n FROM outbox WHERE tenant_id = ? GROUP BY status, mine`,
    userId,
    tenantId,
  )
  const result: OutboxCounts = { pending: 0, conflict: 0, refused: 0, otherUsers: 0 }
  for (const r of rows) {
    if (!r.mine) {
      if (r.status === 'pending') result.otherUsers += r.n
      continue
    }
    if (r.status === 'pending') result.pending += r.n
    else if (r.status === 'conflict') result.conflict += r.n
    else if (r.status === 'rejected') result.refused += r.n
  }
  // A manager's refusal is shown until the next download too.
  const refusedByManager = await db.getFirstAsync<{ n: number }>(
    "SELECT count(*) AS n FROM outbox WHERE tenant_id = ? AND user_id = ? AND status = 'resolved' AND result LIKE '%\"resolution\":\"rejected\"%' AND updated_at > ?",
    tenantId,
    userId,
    new Date(Date.now() - 7 * 86_400_000).toISOString(),
  )
  result.refused += refusedByManager?.n ?? 0
  return result
}

/** Stores the server's answer for a row. */
export async function record(result: SyncOperationResult): Promise<void> {
  const db = await database()
  const status: OutboxStatus = result.status === 'received' ? 'pending' : result.status
  const number = result.outcome?.number ?? null
  await db.runAsync(
    'UPDATE outbox SET status = ?, result = ?, number = coalesce(?, number), attempts = attempts + 1, last_error = NULL, updated_at = ? WHERE id = ?',
    status,
    JSON.stringify(result),
    number,
    new Date().toISOString(),
    result.clientTransactionId,
  )
}

export async function recordFailure(ids: string[], message: string): Promise<void> {
  const db = await database()
  const now = new Date().toISOString()
  for (const id of ids) await db.runAsync('UPDATE outbox SET attempts = attempts + 1, last_error = ?, updated_at = ? WHERE id = ?', message, now, id)
}

// ---- The phone's own bill numbers (one series per phone: M01/26-27/0042) ----

/** India's fiscal year (April to March) of a date, as the server writes it: 26-27. */
export function fiscalYearLabel(date: Date): string {
  const year = date.getMonth() >= 3 ? date.getFullYear() : date.getFullYear() - 1
  const short = year % 100
  return `${String(short).padStart(2, '0')}-${String((short + 1) % 100).padStart(2, '0')}`
}

export function devicePrefix(seriesCode: string, date: Date): string {
  return `${seriesCode}/${fiscalYearLabel(date)}/`
}

/**
 * The next offline bill number of this phone for the date's fiscal year. The counter only goes up, and is never
 * below what the server knows (a reinstall that kept the phone's id continues after the last bill sent).
 */
export async function takeNextNumber(device: DeviceRegistration & { tenantId: string }, date: Date): Promise<string> {
  const prefix = devicePrefix(device.seriesCode, date)
  const key = `next:${device.tenantId}:${prefix}`
  const db = await database()
  let number = ''
  await db.withExclusiveTransactionAsync(async (txn) => {
    const row = await txn.getFirstAsync<{ value: string }>('SELECT value FROM meta WHERE key = ?', key)
    const local = row ? (JSON.parse(row.value) as number) : 1
    const server = prefix === device.prefix ? device.nextNumber : 1
    const next = Math.max(local, server)
    await setMeta(key, next + 1, txn)
    number = `${prefix}${String(next).padStart(4, '0')}`
  })
  return number
}

/** After a new registration: the server's next number, when it is ahead of the phone's. */
export async function noteServerNumber(device: DeviceRegistration & { tenantId: string }): Promise<void> {
  const key = `next:${device.tenantId}:${device.prefix}`
  const local = (await getMeta<number>(key)) ?? 1
  if (device.nextNumber > local) await setMeta(key, device.nextNumber)
}

/**
 * Bills and changes the server took more than 30 days ago are forgotten on the phone (their copy is on the server), so
 * the offline list does not grow forever. Waiting, refused and conflicting work always stays.
 */
export async function forgetOldFinished(now = Date.now()): Promise<void> {
  const db = await database()
  await db.runAsync("DELETE FROM outbox WHERE status IN ('applied', 'duplicate', 'resolved') AND updated_at < ?", new Date(now - 30 * 86_400_000).toISOString())
}
