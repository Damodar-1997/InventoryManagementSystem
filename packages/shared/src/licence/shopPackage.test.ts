import { strToU8, unzipSync, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { LicenceError, packShop, readPackageManifest, unpackShop, type RandomBytes, type ShopPackageData } from './index.ts'

const random: RandomBytes = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n))
const fast = { log2N: 8, r: 8, p: 1 }
const pictureId = '01890a5d-ac96-774b-bcce-b302099a8057'

const shop: ShopPackageData = {
  createdAt: '2026-12-29T10:00:00.000Z',
  shop: { code: 'PABCD1234', name: 'Sri Lakshmi Stores' },
  tables: {
    users: [{ id: 'u1', user_name: 'owner', password_hash: 'scrypt$14$8$1$x$y' }],
    products: Array.from({ length: 200 }, (_, i) => ({ id: `p${i}`, name: `Rice ${i} kg`, selling_paise: 5000 + i, image_id: i === 0 ? pictureId : null })),
  },
  pictures: { [pictureId]: Uint8Array.from([0xff, 0xd8, 0xff, 1, 2, 3]) },
}

describe('the shop package (design 10 §4.7a)', () => {
  it('gives back everything with the right password', async () => {
    const file = await packShop(shop, 'package-pass', random, fast)
    const opened = await unpackShop(file, 'package-pass')
    expect(opened.shop).toEqual(shop.shop)
    expect(opened.createdAt).toBe(shop.createdAt)
    expect(opened.tables).toEqual(shop.tables)
    expect([...opened.pictures[pictureId]!]).toEqual([...shop.pictures[pictureId]!])
  })

  it('is a normal ZIP whose manifest can be read without the password, and whose data is locked', async () => {
    const file = await packShop(shop, 'package-pass', random, fast)
    const files = unzipSync(file)
    expect(Object.keys(files).sort()).toEqual(['README.txt', 'manifest.json', 'shop-data.locked'])
    expect(readPackageManifest(file)).toEqual({ format: 'ims-shop-package', version: 1, createdAt: shop.createdAt, shopName: 'Sri Lakshmi Stores' })
    expect(new TextDecoder().decode(files['shop-data.locked'])).not.toContain('Rice')
    // Compressed: much smaller than the tables as plain JSON.
    expect(file.length).toBeLessThan(JSON.stringify(shop.tables).length / 2)
  })

  it('refuses a wrong password, a short password, another file, and a newer package', async () => {
    const file = await packShop(shop, 'package-pass', random, fast)
    await expect(unpackShop(file, 'wrong-password')).rejects.toMatchObject({ code: 'wrong_password' })
    await expect(packShop(shop, 'short', random, fast)).rejects.toBeInstanceOf(LicenceError)
    expect(() => readPackageManifest(strToU8('not a zip at all'))).toThrow(LicenceError)
    const newer = zipSync({ 'manifest.json': strToU8(JSON.stringify({ format: 'ims-shop-package', version: 99, createdAt: '', shopName: '' })), 'shop-data.locked': new Uint8Array(80) })
    expect(() => readPackageManifest(newer)).toThrow('newer app')
  })
})
