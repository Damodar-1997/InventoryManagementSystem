import { xchacha20poly1305 } from '@noble/ciphers/chacha.js'
import { fromBase64Url, fromUtf8, toBase64Url, utf8, type RandomBytes } from './bytes.ts'
import { LicenceError } from './list.ts'

/**
 * Messages between a shop's staff phone and the owner's main phone (design 11 §9). Each staff phone has its own
 * 32-byte key, made by the main phone when the phone joins. A message is JSON { v, phone, at, nonce, box }: the phone id
 * and the time travel in the clear (the main phone needs the id to find the key) and are sealed into the box as
 * associated data, so they cannot be changed. A message older than 10 minutes, or from the future, is refused.
 */

export const PHONE_LINK_PORT = 47615
export const MESSAGE_MAX_AGE_MS = 10 * 60 * 1000
/** Pairing codes (QR code and file) last as long. */
export const PAIRING_MINUTES = 10

interface Envelope {
  v: 1
  phone: string
  at: number
  nonce: string
  box: string
}

const aad = (phone: string, at: number) => utf8(`IMSPHONE1|${phone}|${at}`)

export function newPhoneKey(random: RandomBytes): string {
  return toBase64Url(random(32))
}

/** Locks a message for (or from) the phone with this key. */
export function sealMessage(payload: unknown, phone: string, key: string, random: RandomBytes, now = Date.now()): string {
  const nonce = random(24)
  const box = xchacha20poly1305(fromBase64Url(key), nonce, aad(phone, now)).encrypt(utf8(JSON.stringify(payload)))
  const envelope: Envelope = { v: 1, phone, at: now, nonce: toBase64Url(nonce), box: toBase64Url(box) }
  return JSON.stringify(envelope)
}

/** The phone id of a message, before it is opened (to look up that phone's key). */
export function messagePhone(message: string): string {
  try {
    const e = JSON.parse(message) as Partial<Envelope>
    if (e.v === 1 && typeof e.phone === 'string' && e.phone) return e.phone
  } catch {
    // Not JSON: refused below.
  }
  throw new LicenceError('bad_format', 'This is not a message from a phone of this shop.')
}

/**
 * Opens a message with the phone's key. A changed message, a wrong key or an old message throws LicenceError.
 * `maxAgeMs` is null for a sync file, which may travel for days (its contents are idempotent).
 */
export function openMessage<T>(message: string, key: string, now = Date.now(), maxAgeMs: number | null = MESSAGE_MAX_AGE_MS): T {
  let e: Envelope
  try {
    e = JSON.parse(message) as Envelope
  } catch {
    throw new LicenceError('bad_format', 'This is not a message from a phone of this shop.')
  }
  if (e.v !== 1 || typeof e.phone !== 'string' || typeof e.at !== 'number' || typeof e.nonce !== 'string' || typeof e.box !== 'string') {
    throw new LicenceError('bad_format', 'This is not a message from a phone of this shop.')
  }
  if (maxAgeMs !== null && (now - e.at > maxAgeMs || e.at - now > MESSAGE_MAX_AGE_MS)) {
    throw new LicenceError('expired', 'This message is too old. Check the time on both phones and try again.')
  }
  let opened: Uint8Array
  try {
    opened = xchacha20poly1305(fromBase64Url(key), fromBase64Url(e.nonce), aad(e.phone, e.at)).decrypt(fromBase64Url(e.box))
  } catch {
    throw new LicenceError('bad_signature', 'This phone is not part of the shop any more, or the message was changed.')
  }
  return JSON.parse(fromUtf8(opened)) as T
}

/** What the main phone's QR code holds to add a phone: its address and a one-time pairing key. */
export interface PairingOffer {
  v: 1
  /** "192.168.1.20:47615", or null when the main phone has no Wi-Fi address (file only). */
  address: string | null
  /** The one-time pairing id and key (the key locks the joining phone's first message). */
  pairing: string
  key: string
  expiresAt: number
}

export function pairingQr(offer: PairingOffer): string {
  return `IMSPAIR1.${toBase64Url(utf8(JSON.stringify(offer)))}`
}

export function readPairingQr(text: string): PairingOffer {
  const trimmed = text.trim()
  if (!trimmed.startsWith('IMSPAIR1.')) throw new LicenceError('bad_format', 'This is not the QR code of the owner’s phone.')
  try {
    const offer = JSON.parse(fromUtf8(fromBase64Url(trimmed.slice('IMSPAIR1.'.length)))) as PairingOffer
    if (offer.v === 1 && typeof offer.pairing === 'string' && typeof offer.key === 'string' && typeof offer.expiresAt === 'number') return offer
  } catch {
    // Refused below.
  }
  throw new LicenceError('bad_format', 'This is not the QR code of the owner’s phone.')
}
