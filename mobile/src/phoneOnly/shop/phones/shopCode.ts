import { joinSecrets, sealWithKey, utf8, type LicenceEntry } from '@ims/shared/licence'
import { mailUrl, randomBytes } from '../../platform'
import { getShopMeta, setShopMeta, shopDatabase } from '../db'
import { ShopError } from '../identity'
import { savedActivationCode } from '../licence'
import { checkMayAdd, createPhone, phonesLeft, removePhone } from './mainPhone'

/**
 * Staff sign-in with a Shop code (ADR 0029), the owner's side. When the owner adds a person (or gives them a new
 * temporary password) with "Let them sign in on their own phone", this phone makes that person's staff phone ahead of
 * time: a new sync phone with a full copy of the shop, locked with a key that only the person's password makes. The
 * app owner's helper (the same Cloudflare Worker that sends e-mail codes) keeps it until the person signs in once, for
 * at most 30 days. The helper never sees the password and cannot open the package.
 */

const TIMEOUT = 60_000
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

interface PackageNote {
  userKey: string
  phoneId: string
  at: string
}

/** "7KQ2M9" → "7KQ-2M9", easier to read out and type. */
export function showShopCode(code: string): string {
  return `${code.slice(0, 3)}-${code.slice(3)}`
}

/** Whether this shop can let staff sign in on their own phones: the helper is set, and sync phones are on. */
export function staffSignInReady(entry: LicenceEntry | null): boolean {
  return mailUrl() !== null && !!entry?.features.includes('PHONE_SYNC')
}

async function post(path: string, body: Record<string, unknown>): Promise<{ status: number; json: Record<string, unknown> }> {
  const url = mailUrl()
  if (!url) throw new ShopError('Staff sign-in is not set up in this app. Ask the app owner.')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT)
  try {
    const response = await fetch(`${url}/join/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    let json: Record<string, unknown> = {}
    try {
      json = (await response.json()) as Record<string, unknown>
    } catch {
      // A plain error page: the status says enough.
    }
    return { status: response.status, json }
  } catch {
    throw new ShopError('No internet. Connect to the internet and try again.')
  } finally {
    clearTimeout(timer)
  }
}

function helperProblem(status: number, json: Record<string, unknown>): ShopError {
  if (status === 403 && json.error === 'unknown_shop') return new ShopError('This shop is not in the app owner’s list. Ask the app owner.')
  if (status === 413) return new ShopError('The shop is too big to send this way. Add the phone with More → Phones → Add a phone.')
  if (status === 500) return new ShopError('Staff sign-in is not set up yet. Ask the app owner.')
  return new ShopError('The helper could not save it. Try again in a few minutes.')
}

async function activation(): Promise<string> {
  const code = await savedActivationCode()
  if (!code) throw new ShopError('This phone is not activated.')
  return code
}

/** The shop's Shop code, without asking the helper (null until the first person is given one). */
export async function savedShopCode(): Promise<string | null> {
  return getShopMeta<string>('shopCode')
}

/** The shop's Shop code, made and taken on the helper the first time. */
export async function ensureShopCode(): Promise<string> {
  const saved = await savedShopCode()
  const activationCode = await activation()
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = attempt === 0 && saved ? saved : Array.from(randomBytes(6), (b) => ALPHABET[b % 32]).join('')
    const { status, json } = await post('claim', { activationCode, shopCode: code })
    if (status === 200) {
      if (code !== saved) await setShopMeta('shopCode', code)
      return code
    }
    if (status !== 409) throw helperProblem(status, json)
  }
  throw new ShopError('The helper could not save it. Try again in a few minutes.')
}

async function notes(): Promise<Record<string, PackageNote>> {
  return (await getShopMeta<Record<string, PackageNote>>('joinPackages')) ?? {}
}

async function saveNotes(next: Record<string, PackageNote>): Promise<void> {
  await setShopMeta('joinPackages', next)
}

/** A package's phone that never signed in again: its place is given back. */
async function dropUnusedPhone(phoneId: string): Promise<void> {
  const row = await (await shopDatabase()).getFirstAsync<{ last_seen_at: string | null; last_sync_at: string | null; created_at: string }>(
    "SELECT last_seen_at, last_sync_at, created_at FROM phones WHERE id = ? AND status = 'active'", phoneId,
  )
  if (row && !row.last_seen_at && row.last_sync_at === null) await removePhone(phoneId)
}

/**
 * Makes the person's staff phone and leaves it on the helper, locked with their (temporary) password. A package made
 * before for the same person is replaced, and its phone, if it never synced, is removed so it does not take a place.
 */
export async function makeJoinPackage(user: { id: string; userName: string; fullName: string }, password: string, entry: LicenceEntry | null): Promise<string> {
  const shopCode = await ensureShopCode()
  const before = (await notes())[user.id]
  if (before) await dropUnusedPhone(before.phoneId)
  checkMayAdd(entry, 'sync', await phonesLeft(entry))
  const secrets = await joinSecrets(password, shopCode, user.userName)
  const join = await createPhone('sync', user.fullName)
  try {
    const packageKey = randomBytes(32)
    const { status, json } = await post('put', {
      activationCode: await activation(),
      shopCode,
      userKey: secrets.userKey,
      proof: secrets.proof,
      wrapped: sealWithKey(packageKey, secrets.wrapKey, randomBytes),
      package: sealWithKey(utf8(JSON.stringify(join)), packageKey, randomBytes),
    })
    if (status !== 200) throw helperProblem(status, json)
  } catch (error) {
    // Not saved: nobody has this phone, so its row (and its bill series) can go completely.
    await (await shopDatabase()).runAsync('DELETE FROM phones WHERE id = ?', join.phoneId)
    throw error
  }
  await saveNotes({ ...(await notes()), [user.id]: { userKey: secrets.userKey, phoneId: join.phoneId, at: new Date().toISOString() } })
  return shopCode
}

/** Takes the person's waiting package off the helper (switched off). Quiet: no internet is not an error here. */
export async function removeJoinPackage(userId: string): Promise<void> {
  const all = await notes()
  const note = all[userId]
  if (!note) return
  const shopCode = await savedShopCode()
  try {
    if (shopCode) await post('delete', { activationCode: await activation(), shopCode, userKey: note.userKey })
    await dropUnusedPhone(note.phoneId)
    delete all[userId]
    await saveNotes(all)
  } catch {
    // Tried again the next time; the helper also forgets it after 30 days.
  }
}

/** A phone removed from the Phones list: its package, if still waiting, goes too. */
export async function removeJoinPackageOfPhone(phoneId: string): Promise<void> {
  const entry = Object.entries(await notes()).find(([, note]) => note.phoneId === phoneId)
  if (entry) await removeJoinPackage(entry[0])
}

/** Whether a person has a package made for them (shown on their page). */
export async function joinPackageOf(userId: string): Promise<PackageNote | null> {
  return (await notes())[userId] ?? null
}
