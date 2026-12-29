import { xchacha20poly1305 } from '@noble/ciphers/chacha.js'
import { scryptAsync } from '@noble/hashes/scrypt.js'
import { concatBytes, fromBase64Url, fromUtf8, sameBytes, toBase64Url, utf8, type RandomBytes } from './bytes.ts'
import { LicenceError } from './list.ts'

/**
 * Passwords and codes kept on the phone (design 10 §4.3): only a slow scrypt hash, never the secret itself. The
 * settings are saved with each hash, so they can be raised later without breaking old hashes.
 *
 * Stored form: `scrypt$<log2 N>$<r>$<p>$<salt>$<hash>` (salt and hash in base64url).
 */

export interface ScryptSettings {
  log2N: number
  r: number
  p: number
}

/** N = 16384, r = 8, p = 1: about 16 MB of memory per check. To be measured on a real phone. */
export const DEFAULT_SCRYPT: ScryptSettings = { log2N: 14, r: 8, p: 1 }

const derive = (secret: string, salt: Uint8Array, s: ScryptSettings, length = 32) =>
  scryptAsync(utf8(secret), salt, { N: 2 ** s.log2N, r: s.r, p: s.p, dkLen: length, asyncTick: 10 })

export async function hashSecret(secret: string, random: RandomBytes, settings: ScryptSettings = DEFAULT_SCRYPT): Promise<string> {
  const salt = random(16)
  const hash = await derive(secret, salt, settings)
  return ['scrypt', settings.log2N, settings.r, settings.p, toBase64Url(salt), toBase64Url(hash)].join('$')
}

function parseHash(stored: string): { settings: ScryptSettings; salt: Uint8Array; hash: Uint8Array } | null {
  const parts = stored.split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') return null
  const [log2N, r, p] = parts.slice(1, 4).map(Number) as [number, number, number]
  if (![log2N, r, p].every((n) => Number.isInteger(n) && n > 0) || log2N > 20) return null
  try {
    return { settings: { log2N, r, p }, salt: fromBase64Url(parts[4]!), hash: fromBase64Url(parts[5]!) }
  } catch {
    return null
  }
}

export async function verifySecret(secret: string, stored: string): Promise<boolean> {
  const parsed = parseHash(stored)
  if (!parsed) return false
  return sameBytes(await derive(secret, parsed.salt, parsed.settings, parsed.hash.length), parsed.hash)
}

/** True when a hash was made with weaker settings than today's, so it should be made again at the next sign-in. */
export function hashNeedsUpgrade(stored: string, settings: ScryptSettings = DEFAULT_SCRYPT): boolean {
  const parsed = parseHash(stored)
  return !parsed || parsed.settings.log2N < settings.log2N || parsed.settings.r < settings.r || parsed.settings.p < settings.p
}

// ---- Text locked with a password (host backup now, shop backup later) ----

const LOCK_PREFIX = 'IMSLOCK1'

function readLockHeader(header: string): ScryptSettings {
  const [prefix, log2N, r, p, ...rest] = header.split('.')
  const settings = { log2N: Number(log2N), r: Number(r), p: Number(p) }
  if (rest.length > 0 || prefix !== LOCK_PREFIX || ![settings.log2N, settings.r, settings.p].every((n) => Number.isInteger(n) && n > 0) || settings.log2N > 20) {
    throw new LicenceError('bad_format', 'This is not a file made by this app.')
  }
  return settings
}

/**
 * Bytes locked with a password, like lockWithPassword but without base64 (for big files such as the shop package).
 * Form: header length (1 byte), header text, salt (16), nonce (24), sealed box.
 */
export async function lockBytesWithPassword(data: Uint8Array, password: string, random: RandomBytes, settings: ScryptSettings = DEFAULT_SCRYPT): Promise<Uint8Array> {
  const salt = random(16)
  const nonce = random(24)
  const key = await derive(password, salt, settings)
  const header = utf8(`${LOCK_PREFIX}.${settings.log2N}.${settings.r}.${settings.p}`)
  const box = xchacha20poly1305(key, nonce, header).encrypt(data)
  return concatBytes(Uint8Array.of(header.length), header, salt, nonce, box)
}

/** Opens bytes locked by lockBytesWithPassword. A wrong password, or changed bytes, throws LicenceError('wrong_password'). */
export async function unlockBytesWithPassword(locked: Uint8Array, password: string): Promise<Uint8Array> {
  const length = locked[0] ?? 0
  if (length === 0 || locked.length < 1 + length + 40 + 16) throw new LicenceError('bad_format', 'This is not a file made by this app.')
  const header = locked.subarray(1, 1 + length)
  const settings = readLockHeader(fromUtf8(header))
  const start = 1 + length
  try {
    const key = await derive(password, locked.slice(start, start + 16), settings)
    return xchacha20poly1305(key, locked.slice(start + 16, start + 40), header).decrypt(locked.slice(start + 40))
  } catch {
    throw new LicenceError('wrong_password', 'The password is wrong, or the file was changed.')
  }
}

/** Locks text with a password: scrypt makes the key, XChaCha20-Poly1305 locks and seals it. */
export async function lockWithPassword(text: string, password: string, random: RandomBytes, settings: ScryptSettings = DEFAULT_SCRYPT): Promise<string> {
  const salt = random(16)
  const nonce = random(24)
  const key = await derive(password, salt, settings)
  const header = `${LOCK_PREFIX}.${settings.log2N}.${settings.r}.${settings.p}`
  const box = xchacha20poly1305(key, nonce, utf8(header)).encrypt(utf8(text))
  return `${header}.${toBase64Url(concatBytes(salt, nonce, box))}`
}

/** Opens locked text. A wrong password, or a changed text, throws LicenceError('wrong_password'). */
export async function unlockWithPassword(locked: string, password: string): Promise<string> {
  const parts = locked.trim().split('.')
  const [prefix, log2N, r, p, body] = parts
  const settings = { log2N: Number(log2N), r: Number(r), p: Number(p) }
  if (parts.length !== 5 || prefix !== LOCK_PREFIX || ![settings.log2N, settings.r, settings.p].every((n) => Number.isInteger(n) && n > 0) || settings.log2N > 20) {
    throw new LicenceError('bad_format', 'This is not a backup made by this app.')
  }
  try {
    const bytes = fromBase64Url(body!)
    const key = await derive(password, bytes.slice(0, 16), settings)
    const header = `${prefix}.${log2N}.${r}.${p}`
    return fromUtf8(xchacha20poly1305(key, bytes.slice(16, 40), utf8(header)).decrypt(bytes.slice(40)))
  } catch {
    throw new LicenceError('wrong_password', 'The password is wrong, or the backup was changed.')
  }
}
