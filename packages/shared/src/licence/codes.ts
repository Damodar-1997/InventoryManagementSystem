import { sha256 } from '@noble/hashes/sha2.js'
import { utf8, type RandomBytes } from './bytes.ts'

/**
 * Codes people read out or type (design 10 §3.4), in Crockford base-32: no I, L, O or U, so 0/O and 1/I/L cannot be
 * mixed up. Typing is forgiving: lower case, spaces, dashes, O for 0 and I or L for 1 are all accepted.
 */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** The first `chars` base-32 characters of the bytes (5 bits each). */
export function toBase32(bytes: Uint8Array, chars: number): string {
  if (chars * 5 > bytes.length * 8) throw new Error('Not enough bytes for the code.')
  let out = ''
  let buffer = 0
  let bits = 0
  let i = 0
  while (out.length < chars) {
    if (bits < 5) {
      buffer = (buffer << 8) | bytes[i++]!
      bits += 8
    }
    bits -= 5
    out += ALPHABET[(buffer >> bits) & 31]
    buffer &= (1 << bits) - 1
  }
  return out
}

/** "7kq2 m9xd" or "7KQ2-M9XD" → "7KQ2M9XD". */
export function normalizeCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
    .replace(/[^0-9A-HJKMNP-TV-Z]/g, '')
}

/** "7KQ2M9XD" → "7KQ2-M9XD". */
export function groupCode(code: string, size: number): string {
  const clean = normalizeCode(code)
  const parts: string[] = []
  for (let i = 0; i < clean.length; i += size) parts.push(clean.slice(i, i + size))
  return parts.join('-')
}

const newCode = (random: RandomBytes, chars: number, group: number) => groupCode(toBase32(random(Math.ceil((chars * 5) / 8)), chars), group)

/** 100 bits: the key to one shop's licence entry. Treated like a password. */
export const ACTIVATION_CODE_LENGTH = 20
export function newActivationCode(random: RandomBytes): string {
  return newCode(random, ACTIVATION_CODE_LENGTH, 5)
}

export function isActivationCode(input: string): boolean {
  return normalizeCode(input).length === ACTIVATION_CODE_LENGTH
}

/** 80 bits, shown once at a shop's set-up: lets the Owner set a new password without internet. */
export function newRecoveryCode(random: RandomBytes): string {
  return newCode(random, 16, 4)
}

/** 50 bits, made by the host for one Owner password reset; valid for 3 days. */
export function newResetCode(random: RandomBytes): string {
  return newCode(random, 10, 5)
}

/** A new random id for this phone, kept in secure storage. */
export function newDeviceId(random: RandomBytes): string {
  return toBase32(random(20), 32)
}

/** The phone code the shop sends to the host ("7KQ2-M9XD"): from the phone's random id, so it cannot be chosen. */
export function phoneCodeOf(deviceId: string): string {
  return groupCode(toBase32(sha256(utf8(`ims-phone:${deviceId}`)), 8), 4)
}

/**
 * The phone code in what the app owner typed or pasted: "7KQ2-M9XD", "7kq2m9xd", or the whole message the shop shared
 * ("Smart Inventory phone code: 7KQ2-M9XD"). Returns "7KQ2-M9XD", or null when no code is found.
 */
export function findPhoneCode(text: string): string | null {
  const whole = normalizeCode(text)
  if (whole.length === 8) return groupCode(whole, 4)
  const grouped = [...text.matchAll(/(?:^|[^0-9A-Za-z])([0-9A-Za-z]{4})[-\s]([0-9A-Za-z]{4})(?![0-9A-Za-z])/g)]
  const last = grouped.at(-1)
  if (!last) return null
  const code = normalizeCode(`${last[1] ?? ''}${last[2] ?? ''}`)
  return code.length === 8 ? groupCode(code, 4) : null
}

export function samePhoneCode(a: string | null | undefined, b: string | null | undefined): boolean {
  return !!a && !!b && normalizeCode(a) === normalizeCode(b)
}

/**
 * Whether a licence entry lets this phone in (ADR 0025): an entry without a phone code is not locked to a phone yet and
 * works on any phone with the activation code; with one, only on that phone.
 */
export function phoneAllowed(entryPhoneCode: string | null | undefined, phone: string | null | undefined): boolean {
  return !entryPhoneCode?.trim() || samePhoneCode(entryPhoneCode, phone)
}
