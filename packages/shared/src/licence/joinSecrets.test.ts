import { pbkdf2Async } from '@noble/hashes/pbkdf2.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { boxIds, concatBytes, fromUtf8, joinSecrets, LicenceError, normalizeShopCode, openWithKey, PBKDF2_ROUNDS, sealWithKey, setNativePbkdf2, toHex, utf8 } from './index.ts'

const random = (n: number) => crypto.getRandomValues(new Uint8Array(n))

describe('staff sign-in with a Shop code (ADR 0029)', () => {
  beforeAll(async () => {
    // Stands in for the phone's own PBKDF2 (the same answers; the self-test checks it).
    await setNativePbkdf2((password, salt, rounds, length) => pbkdf2Async(sha256, password, salt, { c: rounds, dkLen: length }))
  })
  afterAll(async () => {
    await setNativePbkdf2(null)
  })

  it('gives each staff phone two different post boxes for internet sync (ADR 0031)', () => {
    const a = boxIds('key-one')
    expect(a.up).toMatch(/^[0-9a-f]{64}$/)
    expect(a.down).not.toBe(a.up)
    expect(boxIds('key-one')).toEqual(a)
    expect(boxIds('key-two').up).not.toBe(a.up)
  })

  it('reads Shop codes the forgiving way', () => {
    expect(normalizeShopCode('shop-7kq 2m9')).toBe('7KQ2M9')
    expect(normalizeShopCode('7KO-2MI')).toBe('7K02M1')
  })

  it('gives the same secrets on every phone, whatever the case of the user name or the shape of the code', async () => {
    const a = await joinSecrets('Temp#2026', 'SHOP-7KQ2M9', 'Ravi')
    const b = await joinSecrets('Temp#2026', '7kq-2m9', ' ravi ')
    expect(b.userKey).toBe(a.userKey)
    expect(b.proof).toBe(a.proof)
    expect(toHex(b.wrapKey)).toBe(toHex(a.wrapKey))
  })

  it('is PBKDF2-HMAC-SHA256 with the shop and the person as the salt', async () => {
    const key = await pbkdf2Async(sha256, utf8('Temp#2026'), utf8('ims-join:7KQ2M9:ravi'), { c: PBKDF2_ROUNDS, dkLen: 32 })
    const proof = toHex(sha256(concatBytes(utf8('ims-join-proof:'), key)))
    expect((await joinSecrets('Temp#2026', '7KQ2M9', 'ravi')).proof).toBe(proof)
  })

  it('differs for another password, person or shop, and the proof is not the key', async () => {
    const base = await joinSecrets('Temp#2026', '7KQ2M9', 'ravi')
    const otherPassword = await joinSecrets('Temp#2027', '7KQ2M9', 'ravi')
    const otherPerson = await joinSecrets('Temp#2026', '7KQ2M9', 'suresh')
    const otherShop = await joinSecrets('Temp#2026', 'M9XD4K', 'ravi')
    expect(otherPassword.proof).not.toBe(base.proof)
    expect(otherPassword.userKey).toBe(base.userKey)
    expect(otherPerson.userKey).not.toBe(base.userKey)
    expect(otherShop.userKey).not.toBe(base.userKey)
    expect(base.proof).not.toBe(toHex(base.wrapKey))
  })

  it('seals with a key, and a wrong key does not open it', async () => {
    const { wrapKey } = await joinSecrets('Temp#2026', '7KQ2M9', 'ravi')
    const packageKey = random(32)
    const wrapped = sealWithKey(packageKey, wrapKey, random)
    expect(toHex(openWithKey(wrapped, wrapKey))).toBe(toHex(packageKey))
    const box = sealWithKey(utf8('{"shop":"copy"}'), packageKey, random)
    expect(fromUtf8(openWithKey(box, packageKey))).toBe('{"shop":"copy"}')
    const wrong = (await joinSecrets('Temp#2027', '7KQ2M9', 'ravi')).wrapKey
    expect(() => openWithKey(wrapped, wrong)).toThrow(LicenceError)
  })
})
