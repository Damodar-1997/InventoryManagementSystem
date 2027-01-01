import { boxIds, messagePhone, openMessage, sealMessage } from '@ims/shared/licence'
import { mailUrl, randomBytes } from '../../platform'
import { getShopMeta, setShopMeta, shopDatabase } from '../db'
import { ShopError } from '../identity'
import { savedActivationCode } from '../licence'
import { syncWith, type PhoneRow } from './mainPhone'
import { phoneKey, readAnswer, syncRole, type PhoneAnswer, type PhoneRequest } from './role'
import { syncPackageFor, takeReply, type SyncDone } from './staffPhone'
import { buildPackage, lastLogNumber, sharedMetaMark, type SyncReport } from './syncData'

/**
 * Internet sync (ADR 0031): the same sync packages as Wi-Fi and file sync, carried through two post boxes on the app
 * owner's helper for each staff phone. "Up" holds the staff phone's latest package for the owner's phone, "down" the
 * owner's phone's latest package for the staff phone. Each packet holds everything the other side has not confirmed,
 * so a new one simply replaces the old; a phone that was off for a day loses nothing. Packets are sealed with the
 * phone's own key: the helper cannot read them.
 */

/** The owner's choice, sent to the staff phones with the shop settings. Off stops it on every phone. */
export const SETTING_KEY = 'internetSync'
export interface InternetSyncSetting {
  on: boolean
}

export async function internetSyncSetting(): Promise<InternetSyncSetting> {
  return (await getShopMeta<InternetSyncSetting>(SETTING_KEY)) ?? { on: true }
}

export async function setInternetSync(on: boolean): Promise<void> {
  await setShopMeta(SETTING_KEY, { on } satisfies InternetSyncSetting)
  lastRun = null
  // One last round, so the staff phones hear it is off (it travels with the shop settings).
  if (!on) await syncOverInternet(false, true).catch(() => undefined)
}

/** What this phone did last, for its Phones or Sync page (kept on this phone only). */
export interface InternetSyncStatus {
  at: string | null
  /** Last time something came in or went out. */
  changedAt: string | null
  error: string | null
}
const STATUS_KEY = 'internetSyncStatus'
export async function internetSyncStatus(): Promise<InternetSyncStatus> {
  return (await getShopMeta<InternetSyncStatus>(STATUS_KEY)) ?? { at: null, changedAt: null, error: null }
}

/** On a phone that is a staff phone, or an owner's phone with staff phones, when the app has the helper. */
export function internetSyncAvailable(): boolean {
  return mailUrl() !== null
}

const EMPTY: SyncReport = { bills: 0, payments: 0, belowZero: [], overLimit: [], waiting: 0 }

// ---- Talking to the helper ----

class HelperError extends ShopError {}

async function call(path: string, init: RequestInit = {}, timeoutMs = 90_000): Promise<Response> {
  const url = mailUrl()
  if (!url) throw new HelperError('Internet sync is not set up in this app. Ask the app owner.')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let response: Response
  try {
    response = await fetch(`${url}/box/${path}`, { ...init, signal: controller.signal })
  } catch {
    throw new HelperError('No internet. It will try again by itself.')
  } finally {
    clearTimeout(timer)
  }
  if (response.status === 500) throw new HelperError('Internet sync is not switched on at the app owner’s helper yet. Ask the app owner.')
  if (response.status === 403) throw new HelperError('This shop is not in the app owner’s licence list. Ask the app owner.')
  if (response.status === 413) throw new HelperError('Too much to send over the internet at once (many new pictures). Sync once over Wi-Fi.')
  if (response.status === 429) throw new HelperError('Too many syncs today. It will try again tomorrow.')
  return response
}

/** The packet in a box, when it is not the one this phone already has. */
async function readBox(id: string, seen: string | null): Promise<{ text: string; tag: string } | null> {
  const response = await call(id, { headers: seen ? { 'If-None-Match': seen } : {} })
  if (response.status === 304 || response.status === 404 || response.status === 409) return null
  if (response.status !== 200) throw new HelperError('The helper did not answer. It will try again by itself.')
  return { text: await response.text(), tag: response.headers.get('etag') ?? '' }
}

async function fillBox(id: string, text: string): Promise<void> {
  const code = await savedActivationCode()
  if (!code) throw new HelperError('This phone is not activated.')
  const response = await call(id, { method: 'PUT', headers: { 'X-Ims-Code': code, 'Content-Type': 'text/plain' }, body: text }, 180_000)
  if (response.status !== 200) throw new HelperError('The helper did not answer. It will try again by itself.')
}

/** Which of these boxes hold a packet the owner's phone has not seen: one request for all staff phones. */
async function changedBoxes(boxes: { id: string; tag: string | null }[]): Promise<Set<string>> {
  const changed = new Set<string>()
  for (let i = 0; i < boxes.length; i += 50) {
    const response = await call('many', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ boxes: boxes.slice(i, i + 50) }) })
    if (response.status !== 200) throw new HelperError('The helper did not answer. It will try again by itself.')
    for (const id of ((await response.json()) as { changed: string[] }).changed) changed.add(id)
  }
  return changed
}

// ---- A staff phone ----

interface StaffBoxes {
  /** The down packet last taken. */
  downTag: string | null
  /** Our log number and the owner's log number we confirmed in the last up packet. */
  upUpto: number
  ackSent: number
}

async function staffRound(force: boolean): Promise<{ done: SyncDone | null; changed: boolean }> {
  const role = await syncRole()
  const key = await phoneKey()
  if (!role || !key) return { done: null, changed: false }
  const ids = boxIds(key)
  const state = (await getShopMeta<StaffBoxes>('internetBoxes')) ?? { downTag: null, upUpto: -1, ackSent: -1 }
  let done: SyncDone | null = null

  // 1. What the owner's phone left for us.
  const down = await readBox(ids.down, state.downTag)
  if (down) {
    state.downTag = down.tag
    await setShopMeta('internetBoxes', state)
    let answer: PhoneAnswer
    try {
      answer = readAnswer(down.text, role.id, key, null)
    } catch {
      answer = { ok: false, error: '' }
    }
    if (!answer.ok && answer.error) throw new ShopError(answer.error)
    if (answer.ok && answer.pkg) done = { sent: answer.report ?? EMPTY, received: await takeReply(role, answer.pkg) }
  }

  // 2. Ours for the owner's phone: when we have new changes, or have taken theirs (they learn it from our answer).
  const now = (await syncRole()) ?? role
  const last = await lastLogNumber(await shopDatabase())
  let sent = false
  if (force || last > state.upUpto || now.receivedUpto > state.ackSent) {
    const pkg = await syncPackageFor(now)
    const request: PhoneRequest = { type: 'sync', pkg }
    await fillBox(ids.up, sealMessage(request, now.id, key, randomBytes))
    state.upUpto = pkg.upto
    state.ackSent = now.receivedUpto
    sent = pkg.rows.length > 0
    await setShopMeta('internetBoxes', state)
  }
  return { done, changed: done !== null || sent }
}

// ---- The owner's phone ----

interface MainBoxes {
  /** The up packet last taken. */
  upTag: string | null
  /** The staff phone's last confirmed number of ours; null until its first packet (then we know what it has). */
  staffAck: number | null
  /** What our last down packet held and confirmed. */
  downUpto: number
  ackSent: number
  /** The shop settings last sent. */
  metaMark?: string
}

async function mainRound(): Promise<{ changed: boolean; reports: { phone: string; report: SyncReport }[] }> {
  const db = await shopDatabase()
  const phones = await db.getAllAsync<PhoneRow>("SELECT * FROM phones WHERE kind = 'sync' AND status = 'active'")
  if (phones.length === 0) return { changed: false, reports: [] }
  const state = (await getShopMeta<Record<string, MainBoxes>>('internetBoxes')) ?? {}
  const list = phones.map((phone) => ({ phone, ids: boxIds(phone.phone_key), s: state[phone.id] ?? { upTag: null, staffAck: null, downUpto: -1, ackSent: -1 } }))
  const changed = await changedBoxes(list.map((x) => ({ id: x.ids.up, tag: x.s.upTag })))
  const reports: { phone: string; report: SyncReport }[] = []
  const metaMark = await sharedMetaMark(db)
  let anything = false
  let problem: unknown = null

  for (const { phone, ids, s } of list) {
    try {
      let reply: { pkg: Awaited<ReturnType<typeof syncWith>>['pkg']; report: SyncReport } | null = null
      if (changed.has(ids.up)) {
        const up = await readBox(ids.up, s.upTag)
        if (up) {
          s.upTag = up.tag
          let request: PhoneRequest | null = null
          try {
            if (messagePhone(up.text) === phone.id) request = openMessage<PhoneRequest>(up.text, phone.phone_key, Date.now(), null)
          } catch {
            // Not a packet of this phone (or spoiled): its next one replaces it.
          }
          if (request?.type === 'sync') {
            reply = await syncWith(phone, request.pkg)
            s.staffAck = request.pkg.ack
            anything = true
            if (request.pkg.rows.length > 0) reports.push({ phone: phone.name, report: reply.report })
          }
        }
      }
      if (s.staffAck === null) continue
      const row = await db.getFirstAsync<{ received_upto: number }>('SELECT received_upto FROM phones WHERE id = ?', phone.id)
      const receivedUpto = row?.received_upto ?? 0
      // Send when we have something new for it (changes or settings), or took its changes (it learns it from our answer).
      if ((await lastLogNumber(db)) > s.downUpto || receivedUpto > s.ackSent || metaMark !== s.metaMark) {
        const pkg = reply?.pkg ?? (await buildPackage(db, { from: 'main', to: phone.id, since: s.staffAck, ack: receivedUpto }))
        const answer: PhoneAnswer = { ok: true, pkg, report: reply?.report ?? EMPTY }
        await fillBox(ids.down, sealMessage(answer, phone.id, phone.phone_key, randomBytes))
        s.downUpto = pkg.upto
        s.ackSent = pkg.ack
        s.metaMark = metaMark
        if (pkg.rows.length > 0) anything = true
      }
    } catch (error) {
      problem ??= error
    } finally {
      state[phone.id] = s
    }
  }
  await setShopMeta('internetBoxes', state)
  if (problem) throw problem
  return { changed: anything, reports }
}

/** Tells a removed staff phone, so it stops and says why (its next round reads this). */
export async function tellRemoved(phoneId: string): Promise<void> {
  if (!internetSyncAvailable()) return
  try {
    const phone = await (await shopDatabase()).getFirstAsync<{ id: string; phone_key: string }>("SELECT id, phone_key FROM phones WHERE id = ? AND kind = 'sync'", phoneId)
    if (!phone) return
    const answer = { ok: false, error: 'This phone is not part of the shop any more. Ask the owner to add it again.', code: 'phone_removed' }
    await fillBox(boxIds(phone.phone_key).down, sealMessage(answer, phone.id, phone.phone_key, randomBytes))
  } catch {
    // Without internet it finds out at its next Wi-Fi or file sync.
  }
}

// ---- One round, for either phone ----

export interface RoundResult {
  /** Something came in or went out. */
  changed: boolean
  /** On a staff phone: what the last packet from the owner's phone brought. */
  done: SyncDone | null
  /** On the owner's phone: staff phones whose changes came in. */
  reports: { phone: string; report: SyncReport }[]
}

let running: Promise<RoundResult> | null = null
let lastRun: number | null = null

/**
 * One sync round over the internet. Rounds never overlap: a second call waits for the running one. `force` also sends
 * this staff phone's package when nothing changed (the Sync now button).
 */
export function syncOverInternet(force = false, evenWhenOff = false): Promise<RoundResult> {
  running ??= (async () => {
    try {
      if (!internetSyncAvailable() || (!evenWhenOff && !(await internetSyncSetting()).on)) return { changed: false, done: null, reports: [] }
      const role = await syncRole()
      const result: RoundResult = role ? { ...(await staffRound(force)), reports: [] } : { ...(await mainRound()), done: null }
      const at = new Date().toISOString()
      const before = await internetSyncStatus()
      await setShopMeta(STATUS_KEY, { at, changedAt: result.changed ? at : before.changedAt, error: null } satisfies InternetSyncStatus)
      return result
    } catch (error) {
      const before = await internetSyncStatus()
      await setShopMeta(STATUS_KEY, { ...before, at: new Date().toISOString(), error: error instanceof Error ? error.message : String(error) } satisfies InternetSyncStatus)
      throw error
    } finally {
      lastRun = Date.now()
      running = null
    }
  })()
  return running
}

/** For the timer: a quiet round that never throws. Returns whether anything moved. */
export async function quietRound(): Promise<boolean> {
  try {
    return (await syncOverInternet()).changed
  } catch {
    return false
  }
}

/** Milliseconds since the last round ended (null: none yet since the app started). */
export function sinceLastRun(): number | null {
  return lastRun === null ? null : Date.now() - lastRun
}
