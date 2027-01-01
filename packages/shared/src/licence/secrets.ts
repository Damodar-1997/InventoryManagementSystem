import { xchacha20poly1305 } from '@noble/ciphers/chacha.js'
import { pbkdf2Async } from '@noble/hashes/pbkdf2.js'
import { scryptAsync } from '@noble/hashes/scrypt.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { concatBytes, fromBase64Url, fromUtf8, sameBytes, toBase64Url, toHex, utf8, type RandomBytes } from './bytes.ts'
import { LicenceError } from './list.ts'

/**
 * Passwords and codes kept on the phone (design 10 §4.3): only a slow hash, never the secret itself. The settings are
 * saved with each hash, so they can change later without breaking old hashes.
 *
 * Two kinds:
 * - `pbkdf2-sha256$<rounds>$<salt>$<hash>`: PBKDF2-HMAC-SHA256 done by the phone's own crypto (a small native module),
 *   well under a second even on a cheap phone. Used whenever the phone has it (setNativePbkdf2).
 * - `scrypt$<log2 N>$<r>$<p>$<salt>$<hash>`: scrypt in JavaScript. Safe, but phones run it slowly (Hermes has no JIT:
 *   10 seconds or more per check), so it is only used where there is no native PBKDF2 (Expo Go, tests).
 * Salt and hash are base64url. A scrypt hash is made again as PBKDF2 at the next sign-in (hashNeedsUpgrade).
 */

export interface ScryptSettings {
  log2N: number
  r: number
  p: number
}

/** N = 16384, r = 8, p = 1: about 16 MB of memory per check. */
export const DEFAULT_SCRYPT: ScryptSettings = { log2N: 14, r: 8, p: 1 }

/** PBKDF2-HMAC-SHA256 rounds for new hashes. Native code does this in roughly 0.2–0.6 s on a cheap phone. */
export const PBKDF2_ROUNDS = 310_000

/** PBKDF2-HMAC-SHA256 of the given bytes (the phone's own crypto). */
export type Pbkdf2Sha256 = (password: Uint8Array, salt: Uint8Array, rounds: number, length: number) => Promise<Uint8Array>

/** Known answers (worked out with Node's crypto) that a native PBKDF2 must give before it is trusted. */
const SELF_TEST: { password: string; salt: Uint8Array; rounds: number; answer: string }[] = [
  { password: 'password', salt: utf8('IMS-selftest-salt'), rounds: 1000, answer: 'NoEG8jArSMXANNtyHfDRl2ROotWPNARegatSyP29Dqs' },
  { password: 'పాస్-पास-1', salt: Uint8Array.from({ length: 16 }, (_, i) => i), rounds: 3, answer: 'v_xBGBDXIt0WhVpzYQB-fAfTruE1T5d8c1aegI86nMw' },
]

let nativeChecked: Promise<Pbkdf2Sha256 | null> = Promise.resolve(null)
let nativeReady: Pbkdf2Sha256 | null = null

/**
 * Gives this library the phone's own PBKDF2. It is first checked against known answers; one that is missing, fails
 * or gives a wrong answer is not used (the slow JavaScript scrypt stays), so a bad native build can never make hashes
 * that do not open. Resolves to true when it is used.
 */
export function setNativePbkdf2(pbkdf2: Pbkdf2Sha256 | null): Promise<boolean> {
  nativeReady = null
  nativeChecked = (async () => {
    if (!pbkdf2) return null
    try {
      for (const test of SELF_TEST) {
        if (toBase64Url(await pbkdf2(utf8(test.password), test.salt, test.rounds, 32)) !== test.answer) return null
      }
      nativeReady = pbkdf2
      return pbkdf2
    } catch {
      return null
    }
  })()
  return nativeChecked.then(Boolean)
}

const scryptDerive = (secret: string, salt: Uint8Array, s: ScryptSettings, length = 32) =>
  scryptAsync(utf8(secret), salt, { N: 2 ** s.log2N, r: s.r, p: s.p, dkLen: length, asyncTick: 10 })

/** Native when the phone has it; otherwise JavaScript (slow on a phone, but the answer is the same). */
async function pbkdf2Derive(secret: string, salt: Uint8Array, rounds: number, length = 32): Promise<Uint8Array> {
  const native = await nativeChecked
  if (native) return native(utf8(secret), salt, rounds, length)
  return pbkdf2Async(sha256, utf8(secret), salt, { c: rounds, dkLen: length, asyncTick: 10 })
}

/**
 * Hashes a password or code. With no settings given, the phone's fast PBKDF2 is used when it has one; settings (tests)
 * ask for scrypt with those settings.
 */
export async function hashSecret(secret: string, random: RandomBytes, settings?: ScryptSettings): Promise<string> {
  const salt = random(16)
  if (!settings && (await nativeChecked)) {
    const hash = await pbkdf2Derive(secret, salt, PBKDF2_ROUNDS)
    return ['pbkdf2-sha256', PBKDF2_ROUNDS, toBase64Url(salt), toBase64Url(hash)].join('$')
  }
  const s = settings ?? DEFAULT_SCRYPT
  const hash = await scryptDerive(secret, salt, s)
  return ['scrypt', s.log2N, s.r, s.p, toBase64Url(salt), toBase64Url(hash)].join('$')
}

type ParsedHash =
  | { kind: 'scrypt'; settings: ScryptSettings; salt: Uint8Array; hash: Uint8Array }
  | { kind: 'pbkdf2'; rounds: number; salt: Uint8Array; hash: Uint8Array }

function parseHash(stored: string): ParsedHash | null {
  const parts = stored.split('$')
  try {
    if (parts.length === 4 && parts[0] === 'pbkdf2-sha256') {
      const rounds = Number(parts[1])
      if (!Number.isInteger(rounds) || rounds < 1 || rounds > 10_000_000) return null
      return { kind: 'pbkdf2', rounds, salt: fromBase64Url(parts[2]!), hash: fromBase64Url(parts[3]!) }
    }
    if (parts.length !== 6 || parts[0] !== 'scrypt') return null
    const [log2N, r, p] = parts.slice(1, 4).map(Number) as [number, number, number]
    if (![log2N, r, p].every((n) => Number.isInteger(n) && n > 0) || log2N > 20) return null
    return { kind: 'scrypt', settings: { log2N, r, p }, salt: fromBase64Url(parts[4]!), hash: fromBase64Url(parts[5]!) }
  } catch {
    return null
  }
}

export async function verifySecret(secret: string, stored: string): Promise<boolean> {
  const parsed = parseHash(stored)
  if (!parsed || parsed.hash.length === 0) return false
  const made =
    parsed.kind === 'pbkdf2'
      ? await pbkdf2Derive(secret, parsed.salt, parsed.rounds, parsed.hash.length)
      : await scryptDerive(secret, parsed.salt, parsed.settings, parsed.hash.length)
  return sameBytes(made, parsed.hash)
}

/**
 * A made-up hash of today's kind, to check a password against when the user name does not exist: the answer then
 * takes as long as a real check, so its speed does not tell which user names exist.
 */
export function dummySecretHash(): string {
  return nativeReady
    ? `pbkdf2-sha256$${PBKDF2_ROUNDS}$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`
    : 'scrypt$14$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
}

/**
 * True when a hash should be made again at the next sign-in: a scrypt hash on a phone with native PBKDF2 (to make the
 * next sign-ins fast), or weaker settings than today's. A PBKDF2 hash is never turned back into scrypt.
 */
export function hashNeedsUpgrade(stored: string, settings: ScryptSettings = DEFAULT_SCRYPT): boolean {
  const parsed = parseHash(stored)
  if (!parsed) return true
  if (parsed.kind === 'pbkdf2') return parsed.rounds < PBKDF2_ROUNDS
  if (nativeReady) return true
  return parsed.settings.log2N < settings.log2N || parsed.settings.r < settings.r || parsed.settings.p < settings.p
}

// ---- Text and files locked with a password (backups, the shop package, joining a staff phone) ----

/**
 * The header names how the key was made, so either kind opens on any phone:
 * - `IMSLOCK2.<rounds>`: PBKDF2-HMAC-SHA256 (native, fast), used whenever the phone has it;
 * - `IMSLOCK1.<log2 N>.<r>.<p>`: scrypt (older files, Expo Go, tests).
 */
type LockKdf = { kind: 'scrypt'; settings: ScryptSettings } | { kind: 'pbkdf2'; rounds: number }

async function lockKdf(settings: ScryptSettings | undefined): Promise<LockKdf> {
  return !settings && (await nativeChecked) ? { kind: 'pbkdf2', rounds: PBKDF2_ROUNDS } : { kind: 'scrypt', settings: settings ?? DEFAULT_SCRYPT }
}

const lockHeader = (kdf: LockKdf) =>
  kdf.kind === 'pbkdf2' ? `IMSLOCK2.${kdf.rounds}` : `IMSLOCK1.${kdf.settings.log2N}.${kdf.settings.r}.${kdf.settings.p}`

/** Reads a header; null when it is not one of ours. */
function readLockHeader(header: string): LockKdf | null {
  const parts = header.split('.')
  const numbers = parts.slice(1).map(Number)
  if (!numbers.every((n) => Number.isInteger(n) && n > 0)) return null
  if (parts[0] === 'IMSLOCK2' && parts.length === 2 && numbers[0]! <= 10_000_000) return { kind: 'pbkdf2', rounds: numbers[0]! }
  if (parts[0] === 'IMSLOCK1' && parts.length === 4 && numbers[0]! <= 20) return { kind: 'scrypt', settings: { log2N: numbers[0]!, r: numbers[1]!, p: numbers[2]! } }
  return null
}

const lockKey = (password: string, salt: Uint8Array, kdf: LockKdf) =>
  kdf.kind === 'pbkdf2' ? pbkdf2Derive(password, salt, kdf.rounds) : scryptDerive(password, salt, kdf.settings)

/**
 * Bytes locked with a password, like lockWithPassword but without base64 (for big files such as the shop package).
 * Form: header length (1 byte), header text, salt (16), nonce (24), sealed box. Settings (tests) ask for scrypt.
 */
export async function lockBytesWithPassword(data: Uint8Array, password: string, random: RandomBytes, settings?: ScryptSettings): Promise<Uint8Array> {
  const salt = random(16)
  const nonce = random(24)
  const kdf = await lockKdf(settings)
  const key = await lockKey(password, salt, kdf)
  const header = utf8(lockHeader(kdf))
  const box = xchacha20poly1305(key, nonce, header).encrypt(data)
  return concatBytes(Uint8Array.of(header.length), header, salt, nonce, box)
}

/** Opens bytes locked by lockBytesWithPassword. A wrong password, or changed bytes, throws LicenceError('wrong_password'). */
export async function unlockBytesWithPassword(locked: Uint8Array, password: string): Promise<Uint8Array> {
  const length = locked[0] ?? 0
  if (length === 0 || locked.length < 1 + length + 40 + 16) throw new LicenceError('bad_format', 'This is not a file made by this app.')
  const header = locked.subarray(1, 1 + length)
  const kdf = readLockHeader(fromUtf8(header))
  if (!kdf) throw new LicenceError('bad_format', 'This is not a file made by this app.')
  const start = 1 + length
  try {
    const key = await lockKey(password, locked.slice(start, start + 16), kdf)
    return xchacha20poly1305(key, locked.slice(start + 16, start + 40), header).decrypt(locked.slice(start + 40))
  } catch {
    throw new LicenceError('wrong_password', 'The password is wrong, or the file was changed.')
  }
}

/** Locks text with a password: PBKDF2 (or scrypt) makes the key, XChaCha20-Poly1305 locks and seals it. */
export async function lockWithPassword(text: string, password: string, random: RandomBytes, settings?: ScryptSettings): Promise<string> {
  const salt = random(16)
  const nonce = random(24)
  const kdf = await lockKdf(settings)
  const key = await lockKey(password, salt, kdf)
  const header = lockHeader(kdf)
  const box = xchacha20poly1305(key, nonce, utf8(header)).encrypt(utf8(text))
  return `${header}.${toBase64Url(concatBytes(salt, nonce, box))}`
}

/** Opens locked text. A wrong password, or a changed text, throws LicenceError('wrong_password'). */
export async function unlockWithPassword(locked: string, password: string): Promise<string> {
  const parts = locked.trim().split('.')
  const header = parts.slice(0, -1).join('.')
  const kdf = parts.length >= 3 ? readLockHeader(header) : null
  if (!kdf) throw new LicenceError('bad_format', 'This is not a backup made by this app.')
  try {
    const bytes = fromBase64Url(parts[parts.length - 1]!)
    const key = await lockKey(password, bytes.slice(0, 16), kdf)
    return fromUtf8(xchacha20poly1305(key, bytes.slice(16, 40), utf8(header)).decrypt(bytes.slice(40)))
  } catch {
    throw new LicenceError('wrong_password', 'The password is wrong, or the backup was changed.')
  }
}
// ---- Staff sign-in with a Shop code (ADR 0029) ----

/** "7kq 2m9" or "SHOP-7KQ2M9" → "7KQ2M9": the same rules as the other codes (Crockford base-32). */
export function normalizeShopCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/^\s*SHOP[\s-]*/, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
    .replace(/[^0-9A-HJKMNP-TV-Z]/g, '')
}

export interface JoinSecrets {
  /** Names the person's join package on the helper without telling their user name (hex). */
  userKey: string
  /** Shown to the helper to get the package; the helper keeps only this, never the password (hex). */
  proof: string
  /** Opens the package's own key. Never leaves the phone. */
  wrapKey: Uint8Array
}

/**
 * The same secrets on every phone from the Shop code, user name and password: PBKDF2-HMAC-SHA256 (310 000 rounds, the
 * phone's own crypto when it has it) with the shop and the person as the salt, then two different hashes of the result.
 * User names are compared without case, like the sign-in.
 */
export async function joinSecrets(password: string, shopCode: string, userName: string): Promise<JoinSecrets> {
  const who = `${normalizeShopCode(shopCode)}:${userName.trim().toLowerCase()}`
  const key = await pbkdf2Derive(password, utf8(`ims-join:${who}`), PBKDF2_ROUNDS)
  return {
    userKey: toHex(sha256(utf8(`ims-join-user:${who}`))),
    proof: toHex(sha256(concatBytes(utf8('ims-join-proof:'), key))),
    wrapKey: sha256(concatBytes(utf8('ims-join-wrap:'), key)),
  }
}

/**
 * The two post boxes of a staff phone on the helper, for internet sync (ADR 0031): "up" from the staff phone to the
 * owner's phone, "down" back. Made from the phone's own key, which only those two phones have, so nobody else can find
 * (or fill) them. The packets inside are sealed with the same key.
 */
export function boxIds(phoneKey: string): { up: string; down: string } {
  return { up: toHex(sha256(utf8(`ims-box-up:${phoneKey}`))), down: toHex(sha256(utf8(`ims-box-down:${phoneKey}`))) }
}

/** Seals bytes with a 32-byte key (XChaCha20-Poly1305): nonce and box, base64url. */
export function sealWithKey(data: Uint8Array, key: Uint8Array, random: RandomBytes): string {
  const nonce = random(24)
  return toBase64Url(concatBytes(nonce, xchacha20poly1305(key, nonce).encrypt(data)))
}

/** Opens what sealWithKey made. A wrong key, or changed text, throws LicenceError('wrong_password'). */
export function openWithKey(sealed: string, key: Uint8Array): Uint8Array {
  try {
    const bytes = fromBase64Url(sealed)
    return xchacha20poly1305(key, bytes.slice(0, 24)).decrypt(bytes.slice(24))
  } catch {
    throw new LicenceError('wrong_password', 'The password is wrong, or the package was changed.')
  }
}
