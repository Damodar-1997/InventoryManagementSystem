import { xchacha20poly1305 } from '@noble/ciphers/chacha.js'
import { ed25519 } from '@noble/curves/ed25519.js'
import { hkdf } from '@noble/hashes/hkdf.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { businessTypeOf, type BusinessType } from '../business.ts'
import { canonicalJson, concatBytes, fromBase64Url, fromHex, fromUtf8, toBase64Url, toHex, utf8, type RandomBytes } from './bytes.ts'
import { normalizeCode } from './codes.ts'

/**
 * The licence list (design 10 §3): `licences.json` in the app owner's secret gist. The host phone signs it; shop phones
 * check the signature with the public key built into the app, then open only their own entry with their activation
 * code. Readers of the gist see no shop names or states.
 */

export const LICENCE_FORMAT = 1

/** One shop's licence, as the host set it. */
export interface LicenceEntry {
  shopName: string
  status: 'active' | 'inactive'
  /** The phone allowed to use this licence ("7KQ2-M9XD"), or "" when it is not locked to a phone yet (ADR 0025). */
  phoneCode: string
  /** Days a phone may go without reading the list before it stops (1 to 90). */
  checkInDays: number
  /** Last day the shop may work (YYYY-MM-DD), or null for no end date. */
  activeUntil: string | null
  plan: string
  /** The shop's final features: the plan's, plus or minus the host's switches. */
  features: string[]
  /** One-time Owner password reset codes (hashes), each valid until expiresAt. */
  resetCodes: { hash: string; expiresAt: string }[]
  /** A note from the host shown on the shop's phone, or null. */
  message: string | null
  /** How many phones the shop may use, the owner's phone included (design 11 §7). 1 when the list does not say. */
  phonesAllowed: number
  /** The shop's business type (ADR 0032): its words and starting units and categories. general when the list does not say. */
  businessType: BusinessType
}

export const MAX_PHONES = 20

/** The newest app version, for the "A new version is ready" notice. */
export interface AppNotice {
  latestVersion: string
  /** Older versions stop (view and backup only) until they update. */
  minimumVersion: string | null
  downloadUrl: string | null
  note: string | null
}

export interface LicenceList {
  format: number
  /** Goes up by one on every publish; a phone refuses a list older than the last it accepted. */
  sequence: number
  issuedAt: string
  app: AppNotice | null
  /** Lookup id → nonce + locked entry (base64url). */
  shops: Record<string, string>
  /** Ed25519 over the canonical JSON of the other fields (base64url). */
  signature: string
}

export type UnsignedLicenceList = Omit<LicenceList, 'signature'>

export type LicenceErrorCode = 'bad_format' | 'bad_signature' | 'bad_entry' | 'wrong_password' | 'expired'

export class LicenceError extends Error {
  constructor(
    public readonly code: LicenceErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'LicenceError'
  }
}

// ---- Signing keys (host) ----

export interface SigningKey {
  /** 32 bytes, hex. Only on the host phone, in secure storage. */
  secretKey: string
  /** 32 bytes, hex. Built into the app as expo.extra.licence.publicKey. */
  publicKey: string
}

export function newSigningKey(random: RandomBytes): SigningKey {
  const secret = random(32)
  return { secretKey: toHex(secret), publicKey: toHex(ed25519.getPublicKey(secret)) }
}

export function publicKeyOf(secretKeyHex: string): string {
  return toHex(ed25519.getPublicKey(fromHex(secretKeyHex)))
}

// ---- Entries ----

/** Where a shop's entry sits in the list: a hash of its activation code. */
export function lookupIdOf(activationCode: string): string {
  return toHex(sha256(utf8(`ims-licence-lookup:${normalizeCode(activationCode)}`)).slice(0, 16))
}

function entryKey(activationCode: string): Uint8Array {
  return hkdf(sha256, utf8(normalizeCode(activationCode)), utf8('ims-licence-v1'), utf8('entry'), 32)
}

/** Locks one shop's entry with its activation code (a new nonce every time). */
export function sealEntry(activationCode: string, entry: LicenceEntry, random: RandomBytes): { lookupId: string; sealed: string } {
  const lookupId = lookupIdOf(activationCode)
  const nonce = random(24)
  const box = xchacha20poly1305(entryKey(activationCode), nonce, utf8(lookupId)).encrypt(utf8(canonicalJson(entry)))
  return { lookupId, sealed: toBase64Url(concatBytes(nonce, box)) }
}

/** The shop's own entry, or null when the list has none for this code. Throws when the entry was changed. */
export function openEntry(activationCode: string, list: Pick<LicenceList, 'shops'>): LicenceEntry | null {
  const lookupId = lookupIdOf(activationCode)
  const sealed = list.shops[lookupId]
  if (!sealed) return null
  try {
    const bytes = fromBase64Url(sealed)
    const plain = xchacha20poly1305(entryKey(activationCode), bytes.slice(0, 24), utf8(lookupId)).decrypt(bytes.slice(24))
    return parseEntry(JSON.parse(fromUtf8(plain)))
  } catch (error) {
    if (error instanceof LicenceError) throw error
    throw new LicenceError('bad_entry', 'This shop’s licence could not be opened.')
  }
}

function parseEntry(value: unknown): LicenceEntry {
  const v = value as Partial<LicenceEntry> | null
  const ok =
    !!v &&
    typeof v.shopName === 'string' &&
    (v.status === 'active' || v.status === 'inactive') &&
    typeof v.phoneCode === 'string' &&
    Number.isInteger(v.checkInDays) &&
    (v.activeUntil === null || typeof v.activeUntil === 'string') &&
    typeof v.plan === 'string' &&
    Array.isArray(v.features) &&
    v.features.every((f) => typeof f === 'string') &&
    Array.isArray(v.resetCodes) &&
    (v.message === null || typeof v.message === 'string')
  if (!ok) throw new LicenceError('bad_entry', 'This shop’s licence is not in the expected form.')
  return {
    shopName: v.shopName!,
    status: v.status!,
    phoneCode: v.phoneCode!,
    checkInDays: Math.min(90, Math.max(1, v.checkInDays!)),
    activeUntil: v.activeUntil ?? null,
    plan: v.plan!,
    features: [...v.features!],
    resetCodes: v.resetCodes!.filter((r) => !!r && typeof r.hash === 'string' && typeof r.expiresAt === 'string'),
    message: v.message ?? null,
    // Added later (design 11): lists written before it allow only the owner's phone.
    phonesAllowed: Number.isInteger(v.phonesAllowed) ? Math.min(MAX_PHONES, Math.max(1, v.phonesAllowed!)) : 1,
    // Added later (ADR 0032): older lists are general shops.
    businessType: businessTypeOf(v.businessType),
  }
}

// ---- The whole list ----

function signedBytes(list: UnsignedLicenceList): Uint8Array {
  const { format, sequence, issuedAt, app, shops } = list
  return utf8(canonicalJson({ format, sequence, issuedAt, app, shops }))
}

export function signList(list: UnsignedLicenceList, secretKeyHex: string): LicenceList {
  const signature = toBase64Url(ed25519.sign(signedBytes(list), fromHex(secretKeyHex)))
  return { format: list.format, sequence: list.sequence, issuedAt: list.issuedAt, app: list.app, shops: { ...list.shops }, signature }
}

/** Checks the form and the signature. Anything else in the file is ignored. */
export function verifyList(value: unknown, publicKeyHex: string): LicenceList {
  const v = value as Partial<LicenceList> | null
  const wellFormed =
    !!v &&
    v.format === LICENCE_FORMAT &&
    Number.isInteger(v.sequence) &&
    typeof v.issuedAt === 'string' &&
    !Number.isNaN(Date.parse(v.issuedAt)) &&
    (v.app === null || (typeof v.app === 'object' && typeof v.app?.latestVersion === 'string')) &&
    !!v.shops &&
    typeof v.shops === 'object' &&
    Object.values(v.shops).every((s) => typeof s === 'string') &&
    typeof v.signature === 'string'
  if (!wellFormed) throw new LicenceError('bad_format', 'The licence list is not in the expected form.')

  const list: LicenceList = {
    format: v.format!,
    sequence: v.sequence!,
    issuedAt: v.issuedAt!,
    app: v.app
      ? {
          latestVersion: v.app.latestVersion,
          minimumVersion: v.app.minimumVersion ?? null,
          downloadUrl: v.app.downloadUrl ?? null,
          note: v.app.note ?? null,
        }
      : null,
    shops: { ...v.shops! },
    signature: v.signature!,
  }
  let valid = false
  try {
    // Checked over the fields exactly as they arrived; the cleaned copy above is what the app then uses.
    const signed = signedBytes({ format: v.format!, sequence: v.sequence!, issuedAt: v.issuedAt!, app: v.app ?? null, shops: v.shops! })
    valid = ed25519.verify(fromBase64Url(list.signature), signed, fromHex(publicKeyHex))
  } catch {
    valid = false
  }
  if (!valid) throw new LicenceError('bad_signature', 'The licence list is not signed by the app owner.')
  return list
}

/** A one-time Owner password reset code, as kept in the entry. */
export function resetCodeHash(activationCode: string, resetCode: string): string {
  return toHex(sha256(utf8(`ims-reset:${normalizeCode(activationCode)}:${normalizeCode(resetCode)}`)))
}
