import { emptyLicenceMemory, fromUtf8, joinSecrets, LicenceError, normalizeShopCode, openWithKey, readPairingQr, sealMessage, unlockWithPassword } from '@ims/shared/licence'
import * as SecureStore from 'expo-secure-store'
import { mailUrl, randomBytes } from '../../platform'
import { deleteShopDatabase, shopDatabase } from '../db'
import { ShopError } from '../identity'
import { licenceMemory, saveLicenceMemory } from '../licence'
import { shareTextFile } from './files'
import { saveLiveConfig } from './live'
import { sendLine } from './link'
import { phoneKey, readAnswer, savePhoneKey, saveSyncRole, syncRole, type JoinAnswer, type PhoneAnswer, type PhoneRequest, type SyncRole } from './role'
import { applyPackage, buildPackage, newerLicence, syncFileName, type SyncPackage, type SyncReport } from './syncData'

/**
 * A staff phone (design 11): joining a shop with the owner's QR code or a pairing file, and a sync phone's two ways of
 * syncing (directly over Wi-Fi, or by file).
 */

const CODE_KEY = 'ims.shop.activationCode'

function must<T extends PhoneAnswer>(answer: T): Extract<T, { ok: true }> {
  if (!answer.ok) throw new ShopError(answer.error)
  return answer as Extract<T, { ok: true }>
}

/** Sets this phone up from what the main phone gave it. Returns the app mode to switch to. */
async function setUpFrom(join: JoinAnswer): Promise<'shop' | 'live'> {
  if (join.kind === 'live') {
    if (!join.mainAddress) throw new ShopError('The owner’s phone has no Wi-Fi address. Turn on its Wi-Fi or hotspot, and try again.')
    await saveLiveConfig({ phoneId: join.phoneId, phoneKey: join.phoneKey, name: join.name, shopName: join.shopName, address: join.mainAddress })
    return 'live'
  }
  if (!join.snapshot || !join.series) throw new ShopError('The phone file has no copy of the shop. Make a new one on the owner’s phone.')
  // A fresh copy of the shop: whatever an earlier try left on this phone goes.
  await deleteShopDatabase()
  const db = await shopDatabase()
  await applyPackage(db, join.snapshot, 'main')
  const role: SyncRole = {
    kind: 'sync',
    id: join.phoneId,
    name: join.name,
    series: join.series,
    mainPhoneCode: join.mainPhoneCode,
    mainAddress: join.mainAddress,
    sentUpto: 0,
    receivedUpto: join.snapshot.upto,
    lastSyncAt: new Date().toISOString(),
  }
  await saveSyncRole(role)
  await savePhoneKey(join.phoneKey)
  if (join.activationCode) await SecureStore.setItemAsync(CODE_KEY, join.activationCode)
  const main = newerLicence(emptyLicenceMemory, join.snapshot.licence)
  if (main) await saveLicenceMemory(main)
  return 'shop'
}

/** Joins with the QR code shown on the owner's phone (needs the Wi-Fi link). */
export async function joinWithQr(text: string): Promise<'shop' | 'live'> {
  const offer = readPairingQr(text)
  if (Date.now() > offer.expiresAt) throw new ShopError('This QR code is too old. Make a new one on the owner’s phone.')
  if (!offer.address) throw new ShopError('The owner’s phone has no Wi-Fi address. Use "Send as a file instead" on it.')
  const request: PhoneRequest = { type: 'join' }
  const line = await sendLine(offer.address, sealMessage(request, offer.pairing, offer.key, randomBytes))
  const answer = must(readAnswer(line, offer.pairing, offer.key))
  if (!answer.join) throw new ShopError('The owner’s phone did not add this phone. Try again.')
  return setUpFrom(answer.join)
}

/** Joins with a pairing file from the owner's phone and the code shown there. */
export async function joinWithFile(text: string, code: string): Promise<'shop' | 'live'> {
  let json: string
  try {
    json = await unlockWithPassword(text.trim(), code.replace(/[\s-]/g, '').toUpperCase())
  } catch (error) {
    if (error instanceof LicenceError && error.code === 'wrong_password') throw new ShopError('This code does not open the file. Check the code shown on the owner’s phone.')
    throw new ShopError('This is not a phone file from the owner’s phone.')
  }
  return setUpFrom(JSON.parse(json) as JoinAnswer)
}

/**
 * Staff sign-in with a Shop code (ADR 0029): the package the owner's phone left on the app owner's helper, opened with
 * this person's password. Needs the internet once. Returns the app mode to switch to.
 */
export async function joinWithShopCode(shopCode: string, userName: string, password: string): Promise<'shop' | 'live'> {
  const url = mailUrl()
  if (!url) throw new ShopError('Staff sign-in is not set up in this app. Ask the app owner.')
  const code = normalizeShopCode(shopCode)
  if (code.length !== 6) throw new ShopError('A Shop code has 6 letters and numbers, like 7KQ-2M9.')
  if (!userName.trim() || !password) throw new ShopError('Type your user name and password.')
  const secrets = await joinSecrets(password, code, userName)
  let status: number
  let body: { wrapped?: string; package?: string; until?: string } = {}
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 120_000)
  try {
    const response = await fetch(`${url}/join/take`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shopCode: code, userKey: secrets.userKey, proof: secrets.proof }),
      signal: controller.signal,
    })
    status = response.status
    try {
      body = (await response.json()) as typeof body
    } catch {
      // The status says enough.
    }
  } catch {
    throw new ShopError('No internet. Connect to the internet and try again.')
  } finally {
    clearTimeout(timer)
  }
  if (status === 429) throw new ShopError('Too many wrong tries. Wait 15 minutes and try again.')
  if (status === 403) throw new ShopError('The Shop code, user name or password is wrong, or the owner has not let you sign in on your own phone. Ask the owner.')
  if (status !== 200 || !body.wrapped || !body.package) throw new ShopError('The helper did not answer. Try again in a few minutes.')
  let join: JoinAnswer
  try {
    const packageKey = openWithKey(body.wrapped, secrets.wrapKey)
    join = JSON.parse(fromUtf8(openWithKey(body.package, packageKey))) as JoinAnswer
  } catch {
    throw new ShopError('This sign-in could not be opened. Ask the owner to reset your password again.')
  }
  return setUpFrom(join)
}

// ---- Syncing (sync phones) ----

export async function syncPackageFor(role: SyncRole): Promise<SyncPackage> {
  return buildPackage(await shopDatabase(), { from: role.id, to: 'main', since: role.sentUpto, ack: role.receivedUpto })
}

async function requireRole(): Promise<{ role: SyncRole; key: string }> {
  const role = await syncRole()
  const key = await phoneKey()
  if (!role || !key) throw new ShopError('This is not a staff phone.')
  return { role, key }
}

export interface SyncDone {
  /** What the owner's phone took from this phone. */
  sent: SyncReport
  /** What this phone took from the owner's phone. */
  received: SyncReport
}

/** Merges the main phone's reply on this phone. */
export async function takeReply(role: SyncRole, reply: SyncPackage): Promise<SyncReport> {
  if (reply.from !== 'main') throw new ShopError('This reply is not from the owner’s phone.')
  const received = await applyPackage(await shopDatabase(), reply, 'main')
  const own = await licenceMemory()
  const main = newerLicence(own, reply.licence)
  if (main) await saveLicenceMemory(main)
  await saveSyncRole({ ...role, receivedUpto: Math.max(role.receivedUpto, reply.upto), sentUpto: Math.max(role.sentUpto, reply.ack), lastSyncAt: new Date().toISOString() })
  return received
}

/** Sync now, directly over the shop's Wi-Fi (or the owner's hotspot). `address` comes from scanning again. */
export async function syncDirect(address?: string): Promise<SyncDone> {
  const { role, key } = await requireRole()
  const target = address ?? role.mainAddress
  if (!target) throw new ShopError('Scan the QR code on the owner’s Phones page first.')
  const request: PhoneRequest = { type: 'sync', pkg: await syncPackageFor(role) }
  const line = await sendLine(target, sealMessage(request, role.id, key, randomBytes), 180_000)
  const answer = must(readAnswer(line, role.id, key))
  if (!answer.pkg || !answer.report) throw new ShopError('The owner’s phone did not send its part. Try again.')
  const received = await takeReply(address ? { ...role, mainAddress: address } : role, answer.pkg)
  return { sent: answer.report, received }
}

/** Sync by file, step 1: the file for the owner's phone, handed to the share box. */
export async function makeSyncFile(): Promise<boolean> {
  const { role, key } = await requireRole()
  const request: PhoneRequest = { type: 'sync', pkg: await syncPackageFor(role) }
  return shareTextFile(syncFileName(role.series, false), sealMessage(request, role.id, key, randomBytes), 'Send the sync file to the owner')
}

/** Sync by file, step 3: the owner's reply file. */
export async function openReplyFile(text: string): Promise<SyncDone> {
  const { role, key } = await requireRole()
  const answer = must(readAnswer(text.trim(), role.id, key, null))
  if (!answer.pkg || !answer.report) throw new ShopError('This is not a reply file from the owner’s phone.')
  return { sent: answer.report, received: await takeReply(role, answer.pkg) }
}

/** The main phone's address from its Phones page QR code (when its Wi-Fi address changed). */
export function addressFromQr(text: string): string {
  const offer = readPairingQr(text)
  if (!offer.address) throw new ShopError('The owner’s phone has no Wi-Fi address. Turn on its Wi-Fi or hotspot.')
  return offer.address
}

/** Days since the last sync, for the reminder on Home (design 11 §8). */
export function daysSince(at: string | null): number | null {
  if (!at) return null
  return Math.floor((Date.now() - Date.parse(at)) / 86_400_000)
}
