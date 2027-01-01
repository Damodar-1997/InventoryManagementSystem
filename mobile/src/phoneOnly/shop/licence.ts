import {
  acceptList,
  emptyLicenceMemory,
  isActivationCode,
  LicenceError,
  newDeviceId,
  normalizeCode,
  phoneAllowed,
  phoneCodeOf,
  type LicenceEntry,
  type LicenceMemory,
} from '@ims/shared/licence'
import * as SecureStore from 'expo-secure-store'
import { GistError, readLicenceList } from '../gist'
import { licenceConfig, randomBytes } from '../platform'
import { getShopMeta, setShopMeta, shopDatabase } from './db'
import { eraseShopFromPhone } from './erase'

/**
 * The shop phone's licence (design 10 §4.1, §4.4, §4.5). The phone keeps the last good entry and decides by itself;
 * reading the list again (a check-in) runs in the background and never makes a working user wait.
 */
const DEVICE_KEY = 'ims.phoneOnly.deviceId'
const CODE_KEY = 'ims.shop.activationCode'
const MEMORY_KEY = 'licence'

/** This phone's own random id, made once. Uninstalling the app forgets it. */
export async function deviceId(): Promise<string> {
  const saved = await SecureStore.getItemAsync(DEVICE_KEY)
  if (saved) return saved
  const id = newDeviceId(randomBytes)
  await SecureStore.setItemAsync(DEVICE_KEY, id)
  return id
}

export async function phoneCode(): Promise<string> {
  return phoneCodeOf(await deviceId())
}

export async function savedActivationCode(): Promise<string | null> {
  return SecureStore.getItemAsync(CODE_KEY)
}

export async function saveLicenceMemory(memory: LicenceMemory): Promise<void> {
  await setShopMeta(MEMORY_KEY, memory)
}

export async function licenceMemory(): Promise<LicenceMemory> {
  return (await getShopMeta<LicenceMemory>(MEMORY_KEY)) ?? emptyLicenceMemory
}

/** Why an activation or a check-in did not work, in words for the shop. */
export class ActivationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ActivationError'
  }
}

function explain(error: unknown): ActivationError {
  if (error instanceof ActivationError) return error
  if (error instanceof GistError) {
    if (error.kind === 'not_found') return new ActivationError('The licence list could not be found. Ask the app owner.')
    return new ActivationError(error.message)
  }
  if (error instanceof LicenceError) return new ActivationError('The licence list could not be checked. Ask the app owner.')
  return new ActivationError('Something went wrong. Try again.')
}

async function readAndAccept(code: string, memory: LicenceMemory): Promise<LicenceMemory> {
  const config = licenceConfig()
  if (!config) throw new ActivationError('This app version is not ready for phone-only use. Ask the app owner for the right app.')
  try {
    const list = await readLicenceList(config.gistId, config.publicKey)
    const result = acceptList(memory, list, code, new Date())
    // An older list than one already accepted: keep what we had (not a check-in).
    return result.kind === 'accepted' ? result.memory : memory
  } catch (error) {
    throw explain(error)
  }
}

/**
 * The phone still holds a different shop (its own activation code, or users with no code). Activating the new code
 * would otherwise open the old shop's users and data under the new licence. shopName is '' when not known.
 */
export class OtherShopOnPhone extends Error {
  constructor(readonly shopName: string) {
    super('Another shop is on this phone.')
    this.name = 'OtherShopOnPhone'
  }
}

async function otherShopOnPhone(code: string): Promise<boolean> {
  const saved = await savedActivationCode()
  if (saved) return saved !== code
  const row = await (await shopDatabase()).getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM users')
  return (row?.n ?? 0) > 0
}

/**
 * The first check with a new activation code. The entry must exist, be for this phone and be active; then the code
 * and the licence are saved. Internet is needed this once. An activation code belongs to one shop for good (the app
 * owner never changes it), so a different code means a different shop: when the phone still holds another shop it
 * throws OtherShopOnPhone, and with replaceOtherShop the old shop is deleted from the phone first. The same code again
 * keeps the shop's data.
 */
export async function activate(input: string, replaceOtherShop = false): Promise<LicenceEntry> {
  if (!isActivationCode(input)) throw new ActivationError('An activation code has 20 letters and numbers, like ABCDE-23456-FGHJK-78901.')
  const code = normalizeCode(input)
  const memory = await readAndAccept(code, emptyLicenceMemory)
  const entry = memory.entry
  if (!entry) throw new ActivationError('This activation code is not known. Check it, or ask the app owner.')
  if (!phoneAllowed(entry.phoneCode, await phoneCode())) throw new ActivationError('This activation code is for another phone. Send this phone’s code to the app owner.')
  if (entry.status !== 'active') throw new ActivationError('This shop is switched off. Contact the app owner.')
  // Only after the new code is known to work, so a mistyped code never deletes anything.
  if (await otherShopOnPhone(code)) {
    if (!replaceOtherShop) throw new OtherShopOnPhone((await licenceMemory()).entry?.shopName ?? '')
    await eraseShopFromPhone()
  }
  await SecureStore.setItemAsync(CODE_KEY, code)
  await setShopMeta(MEMORY_KEY, memory)
  return entry
}

/** Reads the list again now. Used by the provider, and by the Owner password reset (which needs a fresh entry). */
export async function checkInNow(): Promise<LicenceMemory> {
  const code = await savedActivationCode()
  if (!code) throw new ActivationError('This phone is not activated.')
  const memory = await readAndAccept(code, await licenceMemory())
  await setShopMeta(MEMORY_KEY, memory)
  return memory
}
