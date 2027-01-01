import { hashSecret, verifySecret } from '@ims/shared/licence'
import { mailUrl, randomBytes } from '../platform'
import { getShopMeta, setShopMeta, shopDatabase } from './db'
import { passwordProblem, ShopError, shopBusiness } from './identity'
import { savedActivationCode } from './licence'
import { uuidv7 } from '../../ids'

/**
 * The Owner's e-mail and its 6-digit codes (ADR 0028). The phone makes the code and keeps only its hash; the app
 * owner's mail helper (a free Cloudflare Worker, deploy/mail-worker) e-mails it. A code works once, for 10 minutes,
 * with 5 tries, and only on this phone: someone with only the e-mail, or only the phone, cannot use it.
 */

const CODE_MINUTES = 10
const MAX_TRIES = 5
const TIMEOUT = 20_000

export interface OwnerEmail {
  email: string
  checkedAt: string
}

interface PendingCode {
  hash: string
  email: string
  purpose: 'verify' | 'reset'
  expiresAt: string
  tries: number
  /** A person's own reset (ADR 0030); none for the Owner's saved e-mail (ADR 0028). */
  userId?: string
}

/** Whether this app can send e-mail codes at all (the mail helper is set in app.json). */
export function emailCodesReady(): boolean {
  return mailUrl() !== null
}

export async function ownerEmail(): Promise<OwnerEmail | null> {
  return getShopMeta<OwnerEmail>('ownerEmail')
}

export function isEmail(value: string): boolean {
  const email = value.trim()
  return email.length <= 254 && /^[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}$/i.test(email)
}

/** "damodar@gmail.com" → "da•••••@gmail.com": enough to know which address, not enough to read it. */
export function maskEmail(email: string): string {
  const [name = '', domain = ''] = email.split('@')
  return `${name.slice(0, 2)}${'•'.repeat(Math.max(3, name.length - 2))}@${domain}`
}

function sixDigits(): string {
  // 4 random bytes give 0..4294967295; values above the last full million are drawn again, so every code is as likely.
  for (;;) {
    const b = randomBytes(4)
    const n = ((b[0]! << 24) >>> 0) + (b[1]! << 16) + (b[2]! << 8) + b[3]!
    if (n < 4_294_000_000) return String(n % 1_000_000).padStart(6, '0')
  }
}

async function send(purpose: PendingCode['purpose'], email: string, lang: string, userId?: string): Promise<void> {
  const code = sixDigits()
  await post({ to: email, code, purpose, lang })
  const pending: PendingCode = { hash: await hashSecret(code, randomBytes), email, purpose, expiresAt: new Date(Date.now() + CODE_MINUTES * 60_000).toISOString(), tries: 0, userId }
  await setShopMeta('emailCode', pending)
}

/** Asks the mail helper to send one of its fixed e-mails. */
async function post(body: Record<string, unknown>): Promise<void> {
  const url = mailUrl()
  if (!url) throw new ShopError('E-mail codes are not set up in this app. Ask the app owner.')
  const activationCode = await savedActivationCode()
  if (!activationCode) throw new ShopError('This phone is not activated.')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT)
  let response: Response
  try {
    response = await fetch(`${url}/send-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ activationCode, ...body }),
      signal: controller.signal,
    })
  } catch {
    throw new ShopError('No internet. Connect to the internet and try again.')
  } finally {
    clearTimeout(timer)
  }
  if (response.status === 429) throw new ShopError('Too many e-mails were sent. Try again after an hour.')
  if (response.status === 403) throw new ShopError('This shop’s licence was not found. Ask the app owner.')
  if (response.status === 400) throw new ShopError('Check the e-mail address.')
  if (!response.ok) throw new ShopError('The e-mail could not be sent. Try again later.')
}

/** Checks a typed code against the last one sent for this purpose. Wrong tries are counted; the 5th ends the code. */
async function checkCode(purpose: PendingCode['purpose'], typed: string): Promise<PendingCode> {
  const pending = await getShopMeta<PendingCode>('emailCode')
  const code = typed.replace(/\D/g, '')
  if (!pending || pending.purpose !== purpose) throw new ShopError('Tap Send code first.')
  if (Date.parse(pending.expiresAt) < Date.now()) {
    await setShopMeta('emailCode', null)
    throw new ShopError('This code has ended. Tap Send code again.')
  }
  if (code.length !== 6 || !(await verifySecret(code, pending.hash))) {
    const tries = pending.tries + 1
    await setShopMeta('emailCode', tries >= MAX_TRIES ? null : { ...pending, tries })
    throw new ShopError(tries >= MAX_TRIES ? 'Too many wrong codes. Tap Send code again.' : 'The code is wrong.')
  }
  await setShopMeta('emailCode', null)
  return pending
}

async function audit(action: string, userId: string | null, details?: Record<string, unknown>) {
  const db = await shopDatabase()
  await db.runAsync('INSERT INTO audit_log (id, at, user_id, action, details) VALUES (?, ?, ?, ?, ?)', uuidv7(), new Date().toISOString(), userId, action, details ? JSON.stringify(details) : null)
}

// ---- Saving the Owner's e-mail (signed in as the Owner) ----

/** Sends a code to a new address. It is saved only when the code comes back, so a mistyped address is never kept. */
export async function sendEmailCheckCode(email: string, lang: string): Promise<void> {
  const clean = email.trim().toLowerCase()
  if (!isEmail(clean)) throw new ShopError('Check the e-mail address.')
  await send('verify', clean, lang)
}

export async function confirmOwnerEmail(userId: string, code: string): Promise<OwnerEmail> {
  const pending = await checkCode('verify', code)
  const saved: OwnerEmail = { email: pending.email, checkedAt: new Date().toISOString() }
  await setShopMeta('ownerEmail', saved)
  await audit('owner.email_saved', userId)
  return saved
}

export async function removeOwnerEmail(userId: string): Promise<void> {
  await setShopMeta('ownerEmail', null)
  await audit('owner.email_removed', userId)
}

// ---- Forgot password ----

/** Sends a reset code to the Owner's saved e-mail. Returns the masked address, to show where it went. */
export async function sendResetCode(lang: string): Promise<string> {
  const saved = await ownerEmail()
  if (!saved) throw new ShopError('No e-mail is saved for the owner. Use another way.')
  await send('reset', saved.email, lang)
  return maskEmail(saved.email)
}

export async function resetOwnerWithEmailCode(code: string, newPassword: string): Promise<void> {
  const problem = passwordProblem(newPassword)
  if (problem) throw new ShopError(problem)
  const pending = await checkCode('reset', code)
  const saved = await ownerEmail()
  // The code went to the address saved then; if the address was changed since, it does not count.
  if (!saved || saved.email !== pending.email || pending.userId) throw new ShopError('Tap Send code first.')
  const db = await shopDatabase()
  const id = await getShopMeta<string>('ownerUserId')
  if (!id) throw new ShopError('This shop is not set up.')
  await db.runAsync(
    'UPDATE users SET password_hash = ?, must_change_password = 0, failed_sign_ins = 0, locked_until = NULL, is_active = 1, updated_at = ? WHERE id = ?',
    await hashSecret(newPassword, randomBytes), new Date().toISOString(), id,
  )
  await audit('owner.password_reset', id, { by: 'email_code' })
}

// ---- Each person's own e-mail (ADR 0030) ----

interface PersonRow {
  id: string
  email: string | null
  is_active: number
}

const NO_PERSON_EMAIL = 'No e-mail is saved for this user name. Ask the shop owner to set a new password.'

async function personByName(userName: string): Promise<PersonRow> {
  const row = await (await shopDatabase()).getFirstAsync<PersonRow>('SELECT id, email, is_active FROM users WHERE user_name = ?', userName.trim())
  // Unknown, switched off or no e-mail: the same answer, so the screen does not tell which user names exist.
  if (!row || row.is_active !== 1 || !row.email) throw new ShopError(NO_PERSON_EMAIL)
  return row
}

/** Forgot password for anyone with an e-mail: a code to their own address. Returns the masked address. */
export async function sendPersonResetCode(userName: string, lang: string): Promise<string> {
  if (!userName.trim()) throw new ShopError('Type your user name.')
  const person = await personByName(userName)
  await send('reset', person.email!, lang, person.id)
  return maskEmail(person.email!)
}

export async function resetPersonWithEmailCode(userName: string, code: string, newPassword: string): Promise<void> {
  const problem = passwordProblem(newPassword)
  if (problem) throw new ShopError(problem)
  const person = await personByName(userName)
  const pending = await checkCode('reset', code)
  // The code is for this person and the address they had then.
  if (pending.userId !== person.id || pending.email !== person.email) throw new ShopError('Tap Send code first.')
  await (await shopDatabase()).runAsync(
    'UPDATE users SET password_hash = ?, must_change_password = 0, failed_sign_ins = 0, locked_until = NULL, updated_at = ? WHERE id = ?',
    await hashSecret(newPassword, randomBytes), new Date().toISOString(), person.id,
  )
  await audit('user.password_reset', person.id, { by: 'email_code' })
}

/**
 * The welcome e-mail for a new person: the shop's name, their user name and, when they may sign in on their own phone,
 * the Shop code. Never the password. Returns the masked address.
 */
export async function sendWelcome(person: { email: string; userName: string }, lang: string, shopCode: string | null): Promise<string> {
  const business = await shopBusiness()
  await post({ to: person.email, purpose: 'welcome', lang, shopName: business?.displayName ?? '', userName: person.userName, shopCode: shopCode ?? '' })
  return maskEmail(person.email)
}
