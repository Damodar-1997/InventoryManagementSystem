import { normalizeCode, samePhoneCode } from './codes.ts'
import { LicenceError, openEntry, resetCodeHash, type AppNotice, type LicenceEntry, type LicenceList } from './list.ts'

/**
 * What a shop phone remembers about its licence, and what it decides from it (design 10 §4.4–4.5). The phone works
 * from the last good entry; reading the list again (a "check-in") only refreshes it.
 */
export interface LicenceMemory {
  /** The shop's entry from the last accepted list, or null when that list had none for this code. */
  entry: LicenceEntry | null
  /** When the phone last accepted a list (its own clock). */
  checkedInAt: string | null
  /** The highest list sequence accepted. */
  sequence: number
  /** issuedAt of that list (the host's clock). */
  issuedAt: string | null
  /** The latest time ever seen on this phone's clock. */
  latestSeenAt: string | null
  app: AppNotice | null
}

export const emptyLicenceMemory: LicenceMemory = { entry: null, checkedInAt: null, sequence: -1, issuedAt: null, latestSeenAt: null, app: null }

export type LicenceStopReason =
  | 'not_activated'
  | 'not_found'
  | 'switched_off'
  | 'ended'
  | 'check_in_needed'
  | 'other_phone'
  | 'clock_back'
  | 'update_required'
  /** A staff phone whose kind (live or sync) the app owner switched off (design 11 §7). */
  | 'phone_off'

export type LicenceWarning =
  | { kind: 'check_in_soon'; by: string }
  | { kind: 'ends_soon'; on: string }
  | { kind: 'update_ready'; version: string; downloadUrl: string | null; note: string | null }

export interface LicenceState {
  /** Why the phone is stopped (view and backup only), or null when it works. */
  stopped: LicenceStopReason | null
  warnings: LicenceWarning[]
  /** The phone must read the list before this time. */
  checkInBy: string | null
}

const DAY = 86_400_000
/** A small clock correction (network time) must not stop the shop. */
const CLOCK_SLACK = 10 * 60_000
const CHECK_IN_WARNING = 2 * DAY
const END_WARNING_DAYS = 7

/** Today as YYYY-MM-DD in the phone's own time zone. */
export function localDate(at: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())}`
}

function daysBetween(fromDate: string, toDate: string): number {
  return Math.round((Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / DAY)
}

/** "0.10.2" vs "0.9.0": numeric parts compared in order. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((x) => parseInt(x, 10) || 0)
  const pb = b.split(/[.-]/).map((x) => parseInt(x, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return Math.sign(d)
  }
  return 0
}

/** The phone saw this time on its clock. Kept so that moving the clock back can be noticed. */
export function observeClock(memory: LicenceMemory, now: Date): LicenceMemory {
  if (memory.latestSeenAt && Date.parse(memory.latestSeenAt) >= now.getTime()) return memory
  return { ...memory, latestSeenAt: now.toISOString() }
}

export type AcceptResult =
  | { kind: 'accepted'; memory: LicenceMemory }
  /** Older than a list already accepted: ignored, not a check-in. */
  | { kind: 'older' }

/**
 * A list whose signature has already been checked (verifyList). Accepting it is a check-in: the entry, the time and
 * the sequence are remembered, and the clock record starts again from now, because the phone has just been online.
 * Throws LicenceError('bad_entry') when the shop's entry was changed.
 */
export function acceptList(memory: LicenceMemory, list: LicenceList, activationCode: string, now: Date): AcceptResult {
  if (list.sequence < memory.sequence) return { kind: 'older' }
  const entry = openEntry(activationCode, list)
  return {
    kind: 'accepted',
    memory: {
      entry,
      checkedInAt: now.toISOString(),
      sequence: list.sequence,
      issuedAt: list.issuedAt,
      latestSeenAt: now.toISOString(),
      app: list.app,
    },
  }
}

/** Works out whether the shop may work now, and what to warn about. */
export function decideLicence(memory: LicenceMemory, input: { now: Date; phoneCode: string; appVersion: string }): LicenceState {
  const { now, phoneCode, appVersion } = input
  const warnings: LicenceWarning[] = []
  const app = memory.app
  if (app && compareVersions(app.latestVersion, appVersion) > 0) {
    warnings.push({ kind: 'update_ready', version: app.latestVersion, downloadUrl: app.downloadUrl, note: app.note })
  }

  const entry = memory.entry
  const checkInBy = memory.checkedInAt && entry ? new Date(Date.parse(memory.checkedInAt) + entry.checkInDays * DAY).toISOString() : null
  const stop = (stopped: LicenceStopReason): LicenceState => ({ stopped, warnings, checkInBy })

  if (!memory.checkedInAt) return stop('not_activated')
  if (!entry) return stop('not_found')

  // The clock: never earlier than the latest time this phone has seen, nor a day before the host's last list.
  const latestSeen = memory.latestSeenAt ? Date.parse(memory.latestSeenAt) : 0
  const issued = memory.issuedAt ? Date.parse(memory.issuedAt) : 0
  if (now.getTime() < latestSeen - CLOCK_SLACK || now.getTime() < issued - DAY) return stop('clock_back')

  if (!samePhoneCode(entry.phoneCode, phoneCode)) return stop('other_phone')
  if (entry.status !== 'active') return stop('switched_off')
  if (app?.minimumVersion && compareVersions(appVersion, app.minimumVersion) < 0) return stop('update_required')

  const today = localDate(now)
  if (entry.activeUntil && today > entry.activeUntil) return stop('ended')
  if (checkInBy && now.getTime() > Date.parse(checkInBy)) return stop('check_in_needed')

  if (entry.activeUntil && daysBetween(today, entry.activeUntil) <= END_WARNING_DAYS) warnings.push({ kind: 'ends_soon', on: entry.activeUntil })
  if (checkInBy && Date.parse(checkInBy) - now.getTime() <= CHECK_IN_WARNING) warnings.push({ kind: 'check_in_soon', by: checkInBy })
  return { stopped: null, warnings, checkInBy }
}

/**
 * Checks an Owner password reset code from the host against a freshly read entry. A code works once: the phone keeps
 * the hashes it has used. Returns the hash to remember, or throws.
 */
export function checkResetCode(entry: LicenceEntry, activationCode: string, resetCode: string, used: readonly string[], now: Date): string {
  if (normalizeCode(resetCode).length !== 10) throw new LicenceError('bad_entry', 'A reset code has 10 letters and numbers.')
  const hash = resetCodeHash(activationCode, resetCode)
  const found = entry.resetCodes.find((r) => r.hash === hash)
  if (!found || used.includes(hash)) throw new LicenceError('bad_entry', 'This reset code is wrong or was already used.')
  if (Date.parse(found.expiresAt) < now.getTime()) throw new LicenceError('bad_entry', 'This reset code has expired. Ask the app owner for a new one.')
  return hash
}
