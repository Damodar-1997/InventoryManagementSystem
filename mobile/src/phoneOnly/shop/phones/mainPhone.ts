import {
  LicenceError,
  lockWithPassword,
  messagePhone,
  newPhoneKey,
  openMessage,
  PAIRING_MINUTES,
  pairingQr,
  sealMessage,
  toBase64Url,
  type LicenceEntry,
} from '@ims/shared/licence'
import { uuidv7 } from '../../../ids'
import { randomBytes } from '../../platform'
import { shopDatabase } from '../db'
import { runEngine } from '../engine'
import { activeUser, changeOwnPassword, checkSignIn, localContext, setUserLanguage, shopBusiness, ShopError } from '../identity'
import { phoneCode, savedActivationCode } from '../licence'
import { shareTextFile } from './files'
import { wifiAddress } from './link'
import type { JoinAnswer, LiveLicence, PhoneAnswer, PhoneKind, PhoneRequest } from './role'
import { applyPackage, buildPackage, syncFileName, type SyncPackage, type SyncReport } from './syncData'

/**
 * The owner's main phone (design 11): its list of phones, adding a phone (QR code or pairing file), and answering the
 * shop's other phones over the Wi-Fi link or by sync file. Live phones' requests run here with the shop engine.
 */

export interface PhoneView {
  id: string
  name: string
  kind: PhoneKind
  series: string | null
  status: 'active' | 'removed'
  lastSeenAt: string | null
  lastSyncAt: string | null
  createdAt: string
}

export interface PhoneRow {
  id: string
  name: string
  kind: PhoneKind
  series: string | null
  phone_key: string
  status: 'active' | 'removed'
  sent_upto: number
  received_upto: number
  last_seen_at: string | null
  last_sync_at: string | null
  created_at: string
}

const toView = (r: PhoneRow): PhoneView => ({ id: r.id, name: r.name, kind: r.kind, series: r.series, status: r.status, lastSeenAt: r.last_seen_at, lastSyncAt: r.last_sync_at, createdAt: r.created_at })

export const FEATURE_OF: Record<PhoneKind, string> = { live: 'PHONE_LIVE', sync: 'PHONE_SYNC' }

export async function listPhones(): Promise<PhoneView[]> {
  const rows = await (await shopDatabase()).getAllAsync<PhoneRow>("SELECT * FROM phones ORDER BY status, created_at")
  return rows.map(toView)
}

async function phoneRow(id: string): Promise<PhoneRow | null> {
  return (await shopDatabase()).getFirstAsync<PhoneRow>('SELECT * FROM phones WHERE id = ?', id)
}

/** Removed phones are refused from then on; the row stays, so its series is never given again. */
export async function removePhone(id: string): Promise<void> {
  await (await shopDatabase()).runAsync("UPDATE phones SET status = 'removed' WHERE id = ?", id)
  for (const [token, s] of sessions) if (s.phoneId === id) sessions.delete(token)
}

/** How many more phones the licence allows (the main phone counts as one). */
export async function phonesLeft(entry: LicenceEntry | null): Promise<number> {
  const allowed = entry?.phonesAllowed ?? 1
  const row = await (await shopDatabase()).getFirstAsync<{ n: number }>("SELECT COUNT(*) AS n FROM phones WHERE status = 'active'")
  return Math.max(0, allowed - 1 - (row?.n ?? 0))
}

export function checkMayAdd(entry: LicenceEntry | null, kind: PhoneKind, left: number): void {
  if (!entry?.features.includes(FEATURE_OF[kind])) throw new ShopError('This kind of phone is not switched on for your shop. Ask the app owner.')
  if (left <= 0) throw new ShopError('Your shop has all the phones it may have. Remove one first, or ask the app owner for more.')
}

async function nextSeries(): Promise<string> {
  const rows = await (await shopDatabase()).getAllAsync<{ series: string }>('SELECT series FROM phones WHERE series IS NOT NULL')
  const used = rows.map((r) => Number(r.series.slice(1))).filter((n) => Number.isInteger(n))
  const next = (used.length ? Math.max(...used) : 0) + 1
  if (next > 99) throw new ShopError('This shop has used all 99 phone series.')
  return `S${String(next).padStart(2, '0')}`
}

/** Makes the phone's row and what it needs to start: its key and, for a sync phone, a full copy of the shop. */
export async function createPhone(kind: PhoneKind, name: string): Promise<JoinAnswer> {
  const db = await shopDatabase()
  const business = await shopBusiness()
  if (!business) throw new ShopError('This shop is not set up.')
  const id = uuidv7()
  const key = newPhoneKey(randomBytes)
  const series = kind === 'sync' ? await nextSeries() : null
  // The copy is made before the row, so the new phone has seen the log up to here.
  const snapshot = kind === 'sync' ? await buildPackage(db, { from: 'main', to: id, since: 0, ack: 0, full: true }) : null
  await db.runAsync(
    'INSERT INTO phones (id, name, kind, series, phone_key, status, sent_upto, received_upto, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id, name.trim() || (kind === 'sync' ? series! : 'Phone'), kind, series, key, 'active', snapshot?.upto ?? 0, 0, new Date().toISOString(),
  )
  return {
    phoneId: id,
    phoneKey: key,
    kind,
    name: name.trim(),
    series,
    shopName: business.displayName,
    mainPhoneCode: await phoneCode(),
    mainAddress: await wifiAddress(),
    activationCode: kind === 'sync' ? await savedActivationCode() : null,
    snapshot,
  }
}

// ---- Adding a phone with the QR code (needs the Wi-Fi link) ----

interface Pairing {
  id: string
  key: string
  kind: PhoneKind
  name: string
  expiresAt: number
}

const pairings = new Map<string, Pairing>()

export interface PairingShown {
  qr: string
  address: string | null
  expiresAt: number
}

export async function startPairing(kind: PhoneKind, name: string, entry: LicenceEntry | null): Promise<PairingShown> {
  checkMayAdd(entry, kind, await phonesLeft(entry))
  const pairing: Pairing = { id: uuidv7(), key: newPhoneKey(randomBytes), kind, name, expiresAt: Date.now() + PAIRING_MINUTES * 60_000 }
  pairings.clear()
  pairings.set(pairing.id, pairing)
  const address = await wifiAddress()
  return { qr: pairingQr({ v: 1, address, pairing: pairing.id, key: pairing.key, expiresAt: pairing.expiresAt }), address, expiresAt: pairing.expiresAt }
}

export function stopPairing(): void {
  pairings.clear()
}

// ---- Adding a phone with a pairing file ----

/** A pairing file and its one-time code (8 letters and numbers), for a phone that has no Wi-Fi link. */
export async function makePairingFile(kind: PhoneKind, name: string, entry: LicenceEntry | null): Promise<{ code: string; shared: boolean }> {
  checkMayAdd(entry, kind, await phonesLeft(entry))
  const answer = await createPhone(kind, name)
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const code = Array.from(randomBytes(8), (b) => alphabet[b % alphabet.length]).join('')
  const locked = await lockWithPassword(JSON.stringify(answer), code, randomBytes)
  const shared = await shareTextFile(`join-${answer.series ?? 'live'}.imsjoin`, locked, 'Send the phone file')
  return { code: `${code.slice(0, 4)}-${code.slice(4)}`, shared }
}

// ---- Answering the other phones ----

interface LiveSession {
  userId: string
  phoneId: string
}

/** Live phones' sessions: in memory only, so a restart of the main phone signs them out (design 11 §4). */
const sessions = new Map<string, LiveSession>()

export interface MainLicence {
  entry: LicenceEntry | null
  live: LiveLicence
}

async function touch(id: string): Promise<void> {
  await (await shopDatabase()).runAsync('UPDATE phones SET last_seen_at = ? WHERE id = ?', new Date().toISOString(), id)
}

/** Merges a sync phone's package and makes the answer: what that phone has not seen. */
export async function syncWith(phone: PhoneRow, pkg: SyncPackage): Promise<{ pkg: SyncPackage; report: SyncReport }> {
  const db = await shopDatabase()
  if (pkg.from !== phone.id) throw new ShopError('This sync file is from another phone.')
  const report = await applyPackage(db, pkg, phone.id)
  const reply = await buildPackage(db, { from: 'main', to: phone.id, since: pkg.ack, ack: pkg.upto })
  await db.runAsync('UPDATE phones SET received_upto = MAX(received_upto, ?), sent_upto = ?, last_sync_at = ?, last_seen_at = ? WHERE id = ?', pkg.upto, reply.upto, new Date().toISOString(), new Date().toISOString(), phone.id)
  return { pkg: reply, report }
}

function failure(error: unknown): PhoneAnswer {
  if (error instanceof ShopError || error instanceof LicenceError) return { ok: false, error: error.message }
  return { ok: false, error: error instanceof Error ? error.message : String(error) }
}

async function liveSession(phone: PhoneRow, token: string): Promise<LiveSession> {
  const session = sessions.get(token)
  if (!session || session.phoneId !== phone.id) throw new ShopError('Sign in again.')
  return session
}

async function answer(phone: PhoneRow, request: PhoneRequest, licence: MainLicence): Promise<PhoneAnswer> {
  if (request.type === 'sync') {
    if (phone.kind !== 'sync') throw new ShopError('This phone is not a sync phone.')
    const result = await syncWith(phone, request.pkg)
    return { ok: true, ...result }
  }
  // Live phones work only while the feature is on.
  if (phone.kind !== 'live') throw new ShopError('This phone is not a live phone.')
  if (!licence.entry?.features.includes('PHONE_LIVE')) throw new ShopError('Live phones are switched off for your shop. Ask the app owner.')
  await touch(phone.id)
  const features = licence.entry.features
  const stopped = licence.live.state.stopped !== null
  switch (request.type) {
    case 'signIn': {
      const user = await checkSignIn(request.userName, request.password)
      const token = toBase64Url(randomBytes(24))
      sessions.set(token, { userId: user.id, phoneId: phone.id })
      return { ok: true, token, user, context: await localContext(user.id, features, stopped, licence.entry.businessType), licence: licence.live }
    }
    case 'session': {
      const session = await liveSession(phone, request.token)
      const user = await activeUser(session.userId)
      if (!user) {
        sessions.delete(request.token)
        throw new ShopError('Sign in again.')
      }
      return { ok: true, user, context: await localContext(user.id, features, stopped, licence.entry.businessType), licence: licence.live }
    }
    case 'api': {
      const session = await liveSession(phone, request.token)
      if (!(await activeUser(session.userId))) throw new ShopError('Sign in again.')
      const actor = await localContext(session.userId, features, stopped, licence.entry.businessType)
      const response = await runEngine(request.url, { method: request.method, body: request.body ?? undefined }, actor, { kind: 'live', id: phone.id, series: null })
      return { ok: true, status: response.status, body: await response.text() }
    }
    case 'changePassword': {
      const session = await liveSession(phone, request.token)
      await changeOwnPassword(session.userId, request.current, request.next)
      return { ok: true }
    }
    case 'language': {
      const session = await liveSession(phone, request.token)
      await setUserLanguage(session.userId, request.language)
      return { ok: true }
    }
    case 'signOut':
      sessions.delete(request.token)
      return { ok: true }
    default:
      throw new ShopError('The owner’s phone does not know this request. Update the app on both phones.')
  }
}

/** One line from another phone (the Wi-Fi link): a join with a pairing key, or a message locked with a phone key. */
export async function handleLine(line: string, licence: MainLicence): Promise<string> {
  let id: string
  try {
    id = messagePhone(line)
  } catch {
    return JSON.stringify({ ok: false, error: 'Not a message of this app.' })
  }

  const pairing = pairings.get(id)
  if (pairing) {
    let reply: PhoneAnswer
    try {
      openMessage<PhoneRequest>(line, pairing.key)
      if (Date.now() > pairing.expiresAt) throw new ShopError('This QR code is too old. Make a new one on the owner’s phone.')
      pairings.delete(id)
      checkMayAdd(licence.entry, pairing.kind, await phonesLeft(licence.entry))
      reply = { ok: true, join: await createPhone(pairing.kind, pairing.name) }
    } catch (error) {
      reply = failure(error)
    }
    return sealMessage(reply, id, pairing.key, randomBytes)
  }

  const phone = await phoneRow(id)
  if (!phone || phone.status !== 'active') return JSON.stringify({ ok: false, error: 'This phone is not part of the shop any more. Ask the owner to add it again.', code: 'phone_removed' })
  let reply: PhoneAnswer
  try {
    reply = await answer(phone, openMessage<PhoneRequest>(line, phone.phone_key), licence)
  } catch (error) {
    reply = failure(error)
  }
  return sealMessage(reply, phone.id, phone.phone_key, randomBytes)
}

// ---- Sync by file, on the main phone ----

/** Opens a staff phone's sync file, merges it and shares the reply file. */
export async function openSyncFile(text: string): Promise<{ phone: string; report: SyncReport; shared: boolean }> {
  const id = messagePhone(text.trim())
  const phone = await phoneRow(id)
  if (!phone || phone.status !== 'active') throw new ShopError('This file is from a phone that is not part of the shop.')
  const request = openMessage<PhoneRequest>(text.trim(), phone.phone_key, Date.now(), null)
  if (request.type !== 'sync') throw new ShopError('This is not a sync file.')
  const result = await syncWith(phone, request.pkg)
  const sealed = sealMessage({ ok: true, ...result } satisfies PhoneAnswer, phone.id, phone.phone_key, randomBytes)
  const shared = await shareTextFile(syncFileName(phone.series ?? 'S00', true), sealed, 'Send the reply to the staff phone')
  return { phone: phone.name, report: result.report, shared }
}
