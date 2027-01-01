import { afterEach, describe, expect, it } from 'vitest'
import {
  dummySecretHash,
  lockBytesWithPassword,
  PBKDF2_ROUNDS,
  setNativePbkdf2,
  unlockBytesWithPassword,
  type Pbkdf2Sha256,
  acceptList,
  canonicalJson,
  catalog,
  checkResetCode,
  compareVersions,
  decideLicence,
  effectivePermissions,
  emptyLicenceMemory,
  findPhoneCode,
  fromBase64Url,
  fromUtf8,
  groupCode,
  hashNeedsUpgrade,
  hashSecret,
  isActivationCode,
  LicenceError,
  lockWithPassword,
  newActivationCode,
  newDeviceId,
  newResetCode,
  newSigningKey,
  normalizeCode,
  normalizeFeatures,
  observeClock,
  openEntry,
  phoneAllowed,
  phoneCodeOf,
  resetCodeHash,
  sealEntry,
  shopFeatures,
  signList,
  toBase64Url,
  unlockWithPassword,
  utf8,
  verifyList,
  verifySecret,
  viewOnlyPermissions,
  type LicenceEntry,
  type LicenceList,
  type LicenceMemory,
  type RandomBytes,
} from './index.ts'

const random: RandomBytes = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n))
const fast = { log2N: 8, r: 8, p: 1 }

const phone = phoneCodeOf('device-1')
const code = 'ABCDE-FGHJK-MNPQR-STVWX'
const entry: LicenceEntry = {
  shopName: 'శ్రీ బాలాజీ Stores',
  status: 'active',
  phoneCode: phone,
  checkInDays: 7,
  activeUntil: null,
  plan: 'STANDARD',
  features: ['PRODUCTS', 'SALES'],
  resetCodes: [],
  message: null,
  phonesAllowed: 1,
  businessType: 'general',
}

function makeList(key: string, shops: { code: string; entry: LicenceEntry }[], sequence = 1, issuedAt = '2026-12-28T10:00:00.000Z'): LicenceList {
  const sealed = Object.fromEntries(shops.map((s) => {
    const { lookupId, sealed: box } = sealEntry(s.code, s.entry, random)
    return [lookupId, box]
  }))
  return signList({ format: 1, sequence, issuedAt, app: null, shops: sealed }, key)
}

describe('bytes', () => {
  it('keeps text and bytes the same through base64url and UTF-8', () => {
    const text = 'తెలుగు हिन्दी ₹ 😀'
    expect(fromUtf8(utf8(text))).toBe(text)
    expect(utf8(text)).toEqual(new TextEncoder().encode(text))
    for (const n of [0, 1, 2, 3, 4, 31, 64]) {
      const bytes = random(n)
      expect(fromBase64Url(toBase64Url(bytes))).toEqual(bytes)
    }
    expect(toBase64Url(utf8('hello?>'))).toBe('aGVsbG8_Pg')
  })

  it('writes JSON with sorted keys and no spaces', () => {
    expect(canonicalJson({ b: 1, a: [true, null, { d: 'x', c: undefined }] })).toBe('{"a":[true,null,{"d":"x"}],"b":1}')
  })
})

describe('codes', () => {
  it('accepts codes typed loosely', () => {
    expect(normalizeCode(' abcde-fghjk mnpqr stvwx ')).toBe('ABCDEFGHJKMNPQRSTVWX')
    expect(normalizeCode('o1il')).toBe('0111')
    expect(isActivationCode('abcde fghjk mnpqr stvwx')).toBe(true)
    expect(isActivationCode('ABCDE')).toBe(false)
  })

  it('makes codes of the right shape', () => {
    expect(newActivationCode(random)).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}(-[0-9A-HJKMNP-TV-Z]{5}){3}$/)
    expect(newResetCode(random)).toMatch(/^[0-9A-Z]{5}-[0-9A-Z]{5}$/)
    expect(phone).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/)
    expect(phoneCodeOf('device-1')).toBe(phone)
    expect(phoneCodeOf(newDeviceId(random))).not.toBe(phone)
    expect(groupCode('7kq2m9xd', 4)).toBe('7KQ2-M9XD')
  })

  it('finds the phone code in a pasted message', () => {
    expect(findPhoneCode('7kq2-m9xd')).toBe('7KQ2-M9XD')
    expect(findPhoneCode(' 7KQ2 M9XD ')).toBe('7KQ2-M9XD')
    expect(findPhoneCode('Smart Inventory phone code: 7KQ2-M9XD')).toBe('7KQ2-M9XD')
    expect(findPhoneCode('Smart Inventory phone code: 7KQ2-M9XD\n')).toBe('7KQ2-M9XD')
    expect(findPhoneCode('')).toBeNull()
    expect(findPhoneCode('7KQ2')).toBeNull()
    expect(findPhoneCode('hello there')).toBeNull()
  })
})

describe('the licence list', () => {
  const key = newSigningKey(random)

  it('is accepted only with the right signature', () => {
    const list = makeList(key.secretKey, [{ code, entry }])
    const roundTrip = JSON.parse(JSON.stringify(list)) as unknown
    expect(verifyList(roundTrip, key.publicKey)).toEqual(list)

    const other = newSigningKey(random)
    expect(() => verifyList(roundTrip, other.publicKey)).toThrow(LicenceError)

    const changed = { ...list, sequence: list.sequence + 1 }
    expect(() => verifyList(changed, key.publicKey)).toThrowError(expect.objectContaining({ code: 'bad_signature' }))

    const swapped = { ...list, shops: { ...list.shops, extra: 'x' } }
    expect(() => verifyList(swapped, key.publicKey)).toThrowError(expect.objectContaining({ code: 'bad_signature' }))

    expect(() => verifyList({ format: 2 }, key.publicKey)).toThrowError(expect.objectContaining({ code: 'bad_format' }))
  })

  it('lets each shop open only its own entry', () => {
    const otherCode = newActivationCode(random)
    const list = makeList(key.secretKey, [
      { code, entry },
      { code: otherCode, entry: { ...entry, shopName: 'Ravi Traders' } },
    ])
    expect(openEntry('abcde fghjk mnpqr stvwx', list)).toEqual(entry)
    expect(openEntry(otherCode, list)?.shopName).toBe('Ravi Traders')
    expect(openEntry(newActivationCode(random), list)).toBeNull()
    expect(JSON.stringify(list)).not.toContain('Ravi')
  })

  it('reads the phones allowed, and 1 from a list written before it existed', () => {
    const { phonesAllowed: _left, ...older } = entry
    const list = makeList(key.secretKey, [{ code, entry: older as LicenceEntry }])
    expect(openEntry(code, list)?.phonesAllowed).toBe(1)
    expect(openEntry(code, makeList(key.secretKey, [{ code, entry: { ...entry, phonesAllowed: 4 } }]))?.phonesAllowed).toBe(4)
    expect(openEntry(code, makeList(key.secretKey, [{ code, entry: { ...entry, phonesAllowed: 500 } }]))?.phonesAllowed).toBe(20)
  })

  it('reads the business type, and general from a list written before it existed or with an unknown one', () => {
    const { businessType: _left, ...older } = entry
    expect(openEntry(code, makeList(key.secretKey, [{ code, entry: older as LicenceEntry }]))?.businessType).toBe('general')
    expect(openEntry(code, makeList(key.secretKey, [{ code, entry: { ...entry, businessType: 'food' } }]))?.businessType).toBe('food')
    const odd = { ...entry, businessType: 'bakery' } as unknown as LicenceEntry
    expect(openEntry(code, makeList(key.secretKey, [{ code, entry: odd }]))?.businessType).toBe('general')
  })

  it('refuses an entry moved to another shop or changed', () => {
    const otherCode = newActivationCode(random)
    const list = makeList(key.secretKey, [{ code, entry }, { code: otherCode, entry }])
    const [first, second] = Object.keys(list.shops) as [string, string]
    const moved = { shops: { [first]: list.shops[second]!, [second]: list.shops[first]! } }
    expect(() => openEntry(code, moved)).toThrowError(expect.objectContaining({ code: 'bad_entry' }))

    const sealed = fromBase64Url(list.shops[first]!)
    sealed[30] = sealed[30]! ^ 1
    expect(() => openEntry(code, { shops: { [first]: toBase64Url(sealed) } })).toThrowError(expect.objectContaining({ code: 'bad_entry' }))
  })
})

describe('the phone decides', () => {
  const key = newSigningKey(random)
  const now = new Date('2026-12-28T12:00:00.000Z')
  const at = (days: number) => new Date(now.getTime() + days * 86_400_000)
  const decide = (memory: LicenceMemory, when = now, appVersion = '0.2.0') => decideLicence(memory, { now: when, phoneCode: phone, appVersion })

  function accepted(e: LicenceEntry, sequence = 1): LicenceMemory {
    const result = acceptList(emptyLicenceMemory, makeList(key.secretKey, [{ code, entry: e }], sequence), code, now)
    if (result.kind !== 'accepted') throw new Error('not accepted')
    return result.memory
  }

  it('works when active, warns before the check-in deadline, then stops', () => {
    const memory = accepted(entry)
    expect(decide(emptyLicenceMemory).stopped).toBe('not_activated')
    expect(decide(memory)).toEqual({ stopped: null, warnings: [], checkInBy: at(7).toISOString() })
    expect(decide(observeClock(memory, at(5.5)), at(5.5)).warnings).toEqual([{ kind: 'check_in_soon', by: at(7).toISOString() }])
    expect(decide(observeClock(memory, at(7.1)), at(7.1)).stopped).toBe('check_in_needed')
  })

  it('works on any phone while the shop is not locked to a phone', () => {
    expect(decide(accepted({ ...entry, phoneCode: '' })).stopped).toBeNull()
    expect(phoneAllowed('', phoneCodeOf('device-2'))).toBe(true)
    expect(phoneAllowed(phone, phoneCodeOf('device-2'))).toBe(false)
    expect(phoneAllowed(phone.toLowerCase().replace('-', ''), phone)).toBe(true)
  })

  it('stops when switched off, ended, on another phone, or with the clock moved back', () => {
    expect(decide(accepted({ ...entry, status: 'inactive' })).stopped).toBe('switched_off')
    expect(decide(accepted({ ...entry, phoneCode: phoneCodeOf('device-2') })).stopped).toBe('other_phone')

    const ending = accepted({ ...entry, activeUntil: '2027-01-02' })
    expect(decide(ending).warnings).toEqual([{ kind: 'ends_soon', on: '2027-01-02' }])
    expect(decide(observeClock(ending, at(6)), at(6)).stopped).toBe('ended')

    const seen = observeClock(accepted(entry), at(2))
    expect(decide(seen, at(1)).stopped).toBe('clock_back')
    expect(decide(seen, at(2)).stopped).toBeNull()
  })

  it('stops for a required update and warns for a newer one', () => {
    const memory = { ...accepted(entry), app: { latestVersion: '0.3.0', minimumVersion: '0.2.1', downloadUrl: 'https://example.com/app.apk', note: null } }
    expect(decide(memory, now, '0.2.0').stopped).toBe('update_required')
    const ok = decide(memory, now, '0.2.1')
    expect(ok.stopped).toBeNull()
    expect(ok.warnings[0]).toMatchObject({ kind: 'update_ready', version: '0.3.0' })
    expect(compareVersions('0.10.0', '0.9.9')).toBe(1)
  })

  it('ignores an older list and stops when the shop was removed', () => {
    const memory = accepted(entry, 5)
    expect(acceptList(memory, makeList(key.secretKey, [{ code, entry: { ...entry, status: 'inactive' } }], 4), code, now).kind).toBe('older')
    const removed = acceptList(memory, makeList(key.secretKey, [], 6), code, now)
    expect(removed.kind === 'accepted' && decide(removed.memory).stopped).toBe('not_found')
  })

  it('accepts a reset code once, before it expires', () => {
    const reset = newResetCode(random)
    const withCode = { ...entry, resetCodes: [{ hash: resetCodeHash(code, reset), expiresAt: at(3).toISOString() }] }
    const hash = checkResetCode(withCode, code, reset.toLowerCase(), [], now)
    expect(() => checkResetCode(withCode, code, reset, [hash], now)).toThrow(LicenceError)
    expect(() => checkResetCode(withCode, code, reset, [], at(4))).toThrow(/expired/)
    expect(() => checkResetCode(withCode, code, newResetCode(random), [], now)).toThrow(LicenceError)
  })
})

describe('secrets', () => {
  it('checks a password against its hash', async () => {
    const stored = await hashSecret('Shop@1234', random, fast)
    expect(stored).toMatch(/^scrypt\$8\$8\$1\$/)
    expect(await verifySecret('Shop@1234', stored)).toBe(true)
    expect(await verifySecret('shop@1234', stored)).toBe(false)
    expect(await verifySecret('Shop@1234', 'nonsense')).toBe(false)
    expect(hashNeedsUpgrade(stored)).toBe(true)
  })

  it('locks text with a password', async () => {
    const locked = await lockWithPassword('{"shops":[]} తెలుగు', 'backup pass', random, fast)
    expect(await unlockWithPassword(locked, 'backup pass')).toBe('{"shops":[]} తెలుగు')
    await expect(unlockWithPassword(locked, 'wrong')).rejects.toMatchObject({ code: 'wrong_password' })
    await expect(unlockWithPassword('hello', 'x')).rejects.toMatchObject({ code: 'bad_format' })
  })
})

describe('the phone’s fast PBKDF2', () => {
  // Web Crypto (built into Node) stands in for the phone's native module.
  const webPbkdf2 = (hash: string): Pbkdf2Sha256 => async (password, salt, rounds, length) => {
    const key = await globalThis.crypto.subtle.importKey('raw', password as BufferSource, 'PBKDF2', false, ['deriveBits'])
    return new Uint8Array(await globalThis.crypto.subtle.deriveBits({ name: 'PBKDF2', hash, salt: salt as BufferSource, iterations: rounds }, key, length * 8))
  }
  const nodePbkdf2 = webPbkdf2('SHA-256')
  afterEach(async () => {
    await setNativePbkdf2(null)
  })

  it('is used only when it gives the known answers', async () => {
    expect(await setNativePbkdf2(nodePbkdf2)).toBe(true)
    expect(await setNativePbkdf2(webPbkdf2('SHA-1'))).toBe(false)
    expect(await setNativePbkdf2(async () => Promise.reject(new Error('no module')))).toBe(false)
    // A wrong one leaves the slow scrypt in place.
    expect(await hashSecret('Shop@1234', random)).toMatch(/^scrypt\$14\$/)
  }, 30_000)

  it('makes and checks PBKDF2 hashes, and moves scrypt hashes over', async () => {
    const old = await hashSecret('Shop@1234', random, fast)
    await setNativePbkdf2(nodePbkdf2)
    const stored = await hashSecret('Shop@1234', random)
    expect(stored).toMatch(new RegExp(`^pbkdf2-sha256\\$${PBKDF2_ROUNDS}\\$`))
    expect(await verifySecret('Shop@1234', stored)).toBe(true)
    expect(await verifySecret('shop@1234', stored)).toBe(false)
    expect(await verifySecret('Shop@1234', old)).toBe(true)
    expect(hashNeedsUpgrade(old)).toBe(true)
    expect(hashNeedsUpgrade(stored)).toBe(false)
    expect(hashNeedsUpgrade('pbkdf2-sha256$1000$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA')).toBe(true)
    expect(dummySecretHash()).toMatch(/^pbkdf2-sha256\$/)
    expect(await verifySecret('Shop@1234', dummySecretHash())).toBe(false)

    // Without the native module (Expo Go) the same hash still opens, in JavaScript; it is never turned back.
    await setNativePbkdf2(null)
    expect(await verifySecret('Shop@1234', stored)).toBe(true)
    expect(hashNeedsUpgrade(stored)).toBe(false)
    expect(dummySecretHash()).toMatch(/^scrypt\$/)
  }, 60_000)

  it('locks text and files with it, and still opens scrypt-locked ones', async () => {
    const old = await lockWithPassword('old', 'backup pass', random, fast)
    await setNativePbkdf2(nodePbkdf2)
    const locked = await lockWithPassword('{"shops":[]} తెలుగు', 'backup pass', random)
    expect(locked).toMatch(new RegExp(`^IMSLOCK2\\.${PBKDF2_ROUNDS}\\.`))
    expect(await unlockWithPassword(locked, 'backup pass')).toBe('{"shops":[]} తెలుగు')
    await expect(unlockWithPassword(locked, 'wrong')).rejects.toMatchObject({ code: 'wrong_password' })
    expect(await unlockWithPassword(old, 'backup pass')).toBe('old')
    await expect(unlockWithPassword('IMSLOCK2.abc.xyz', 'x')).rejects.toMatchObject({ code: 'bad_format' })

    const bytes = await lockBytesWithPassword(utf8('package'), 'pass word', random)
    expect(fromUtf8(bytes.subarray(1, 1 + bytes[0]!))).toBe(`IMSLOCK2.${PBKDF2_ROUNDS}`)
    expect(fromUtf8(await unlockBytesWithPassword(bytes, 'pass word'))).toBe('package')
    await expect(unlockBytesWithPassword(bytes, 'wrong')).rejects.toMatchObject({ code: 'wrong_password' })
  }, 60_000)
})

describe('the catalogue on the phone', () => {
  it('keeps only whole, phone-only feature lists', () => {
    expect(normalizeFeatures(['SALES', 'MOBILE_APP', 'OFFLINE_BILLING', 'GST', 'EXPIRY'])).toEqual(['PRODUCTS', 'SALES', 'GST'])
    expect(shopFeatures(['PRODUCTS', 'INVENTORY', 'BATCH_TRACKING', 'SALES'], ['CUSTOMERS'], ['INVENTORY'])).toEqual(['PRODUCTS', 'CUSTOMERS', 'SALES'])
    for (const plan of catalog.plans) expect(normalizeFeatures(plan.features).length).toBeGreaterThan(0)
  })

  it('has the phone-only features for more phones, which need sales', () => {
    expect(normalizeFeatures(['SALES', 'PHONE_LIVE', 'PHONE_SYNC'])).toEqual(['PRODUCTS', 'SALES', 'PHONE_LIVE', 'PHONE_SYNC'])
    expect(normalizeFeatures(['PHONE_LIVE'])).toEqual(['PRODUCTS'])
    expect(catalog.features.some((f) => f.code === 'PHONE_LIVE')).toBe(false)
  })

  it('works out permissions like the server, and a stopped shop keeps only looking', () => {
    const owner = catalog.roles.find((r) => r.code === 'TENANT_ADMIN')!
    expect(catalog.roles).toHaveLength(6)
    const perms = effectivePermissions(owner.permissions, [{ code: 'users.manage', isGranted: false }], ['PRODUCTS', 'SALES'])
    expect(perms).toContain('sales.invoice.create')
    expect(perms).toContain('users.view')
    expect(perms).not.toContain('users.manage')
    expect(perms).not.toContain('inventory.view')

    const looking = viewOnlyPermissions(perms)
    expect(looking).toContain('products.view')
    expect(looking).toContain('sales.invoice.reprint')
    expect(looking).not.toContain('sales.invoice.create')
    expect(looking).not.toContain('products.manage')
  })
})
