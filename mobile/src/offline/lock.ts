import type { MeContext } from '@ims/shared'
import * as Crypto from 'expo-crypto'
import * as LocalAuthentication from 'expo-local-authentication'
import * as SecureStore from 'expo-secure-store'
import { deleteMeta, getMeta, setMeta } from './db'
import { cachedSettings } from './store'

/**
 * Opening the app without internet (docs/design/05 §6): the user set a PIN while online; for GraceHours after the
 * last online sign-in (business setting, 72 by default) the PIN, or the phone's fingerprint, opens the app with the
 * permissions the user had then. Five wrong PINs end the session (the PIN and saved access are forgotten), but the
 * work waiting to be sent stays. The PIN itself is never stored: only a salted SHA-256 hash, in secure storage.
 */

const PIN_KEY = 'ims.offline.pin'
const BIO_KEY = 'ims.offline.fingerprint'
export const MAX_PIN_ATTEMPTS = 5
const DEFAULT_GRACE_HOURS = 72

interface StoredPin {
  salt: string
  hash: string
  failures: number
  /** The user the PIN belongs to. */
  userId: string
}

interface SavedAccess {
  context: MeContext
  /** When the server last confirmed this user's access. */
  confirmedAt: string
}

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')

async function hashPin(pin: string, salt: string): Promise<string> {
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `${salt}:${pin}`)
}

export function validPin(pin: string): boolean {
  return /^\d{4,6}$/.test(pin)
}

async function readPin(): Promise<StoredPin | null> {
  const text = await SecureStore.getItemAsync(PIN_KEY)
  return text ? (JSON.parse(text) as StoredPin) : null
}

export async function hasPin(userId?: string): Promise<boolean> {
  const pin = await readPin()
  return !!pin && (!userId || pin.userId === userId)
}

export async function setPin(pin: string, userId: string): Promise<void> {
  if (!validPin(pin)) throw new Error('Use 4 to 6 digits.')
  const salt = hex(Crypto.getRandomBytes(16))
  await SecureStore.setItemAsync(PIN_KEY, JSON.stringify({ salt, hash: await hashPin(pin, salt), failures: 0, userId } satisfies StoredPin))
}

export type PinCheck = { ok: true } | { ok: false; attemptsLeft: number }

/** Checks the PIN; the fifth wrong one forgets the PIN and the saved access (attemptsLeft 0). */
export async function checkPin(pin: string): Promise<PinCheck> {
  const stored = await readPin()
  if (!stored) return { ok: false, attemptsLeft: 0 }
  if ((await hashPin(pin, stored.salt)) === stored.hash) {
    await SecureStore.setItemAsync(PIN_KEY, JSON.stringify({ ...stored, failures: 0 }))
    return { ok: true }
  }
  const failures = stored.failures + 1
  if (failures >= MAX_PIN_ATTEMPTS) {
    await forgetOfflineAccess()
    return { ok: false, attemptsLeft: 0 }
  }
  await SecureStore.setItemAsync(PIN_KEY, JSON.stringify({ ...stored, failures }))
  return { ok: false, attemptsLeft: MAX_PIN_ATTEMPTS - failures }
}

/** Forgets the PIN, the fingerprint choice and the saved access. The outbox is not touched. */
export async function forgetOfflineAccess(): Promise<void> {
  await SecureStore.deleteItemAsync(PIN_KEY)
  await SecureStore.deleteItemAsync(BIO_KEY)
  await deleteMeta('access')
}

/** After every online sign-in or refresh: what the user may do, for opening the app offline. */
export async function saveAccess(context: MeContext): Promise<void> {
  await setMeta('access', { context, confirmedAt: new Date().toISOString() } satisfies SavedAccess)
}

export async function savedAccess(): Promise<SavedAccess | null> {
  return getMeta<SavedAccess>('access')
}

/** The saved access, when a PIN is set for its user and the grace period has not run out. */
export async function offlineUnlockable(): Promise<{ context: MeContext; until: Date } | null> {
  const access = await savedAccess()
  if (!access || !(await hasPin(access.context.user.id))) return null
  const hours = (await cachedSettings())?.graceHours ?? DEFAULT_GRACE_HOURS
  const until = new Date(new Date(access.confirmedAt).getTime() + hours * 3_600_000)
  return until.getTime() > Date.now() ? { context: access.context, until } : null
}

// ---- Fingerprint / face ----

export async function fingerprintAvailable(): Promise<boolean> {
  try {
    return (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync())
  } catch {
    return false
  }
}

export async function fingerprintOn(): Promise<boolean> {
  return (await SecureStore.getItemAsync(BIO_KEY)) === '1'
}

export async function setFingerprint(on: boolean): Promise<void> {
  if (on) await SecureStore.setItemAsync(BIO_KEY, '1')
  else await SecureStore.deleteItemAsync(BIO_KEY)
}

export async function unlockWithFingerprint(): Promise<boolean> {
  const result = await LocalAuthentication.authenticateAsync({ promptMessage: 'Open the Inventory app', cancelLabel: 'Use PIN', disableDeviceFallback: true })
  return result.success
}
