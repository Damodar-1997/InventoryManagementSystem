import { describe, expect, it } from 'vitest'
import { LicenceError, messagePhone, newPhoneKey, openMessage, pairingQr, readPairingQr, sealMessage, type RandomBytes } from './index.ts'

const random: RandomBytes = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n))

describe('messages between the phones of a shop (design 11 §9)', () => {
  const key = newPhoneKey(random)
  const now = Date.parse('2026-12-29T10:00:00Z')

  it('opens a message with the phone’s key and names the phone', () => {
    const sealed = sealMessage({ hello: 'world', n: 3 }, 'phone-1', key, random, now)
    expect(messagePhone(sealed)).toBe('phone-1')
    expect(openMessage(sealed, key, now + 1000)).toEqual({ hello: 'world', n: 3 })
  })

  it('refuses another key, a changed phone id and a changed box', () => {
    const sealed = sealMessage({ a: 1 }, 'phone-1', key, random, now)
    expect(() => openMessage(sealed, newPhoneKey(random), now)).toThrow(LicenceError)
    const other = JSON.stringify({ ...JSON.parse(sealed), phone: 'phone-2' })
    expect(() => openMessage(other, key, now)).toThrow(LicenceError)
    const e = JSON.parse(sealed) as { box: string }
    const changed = JSON.stringify({ ...JSON.parse(sealed), box: (e.box.startsWith('A') ? 'B' : 'A') + e.box.slice(1) })
    expect(() => openMessage(changed, key, now)).toThrow(LicenceError)
  })

  it('refuses a message older than 10 minutes, but not a sync file', () => {
    const sealed = sealMessage({ a: 1 }, 'phone-1', key, random, now)
    expect(() => openMessage(sealed, key, now + 11 * 60 * 1000)).toThrow(/too old/)
    expect(openMessage(sealed, key, now + 3 * 24 * 3600 * 1000, null)).toEqual({ a: 1 })
  })

  it('reads back the pairing QR code and refuses other codes', () => {
    const offer = { v: 1 as const, address: '192.168.1.20:47615', pairing: 'p1', key, expiresAt: now + 600000 }
    expect(readPairingQr(pairingQr(offer))).toEqual(offer)
    expect(() => readPairingQr('https://example.com')).toThrow(LicenceError)
  })
})
