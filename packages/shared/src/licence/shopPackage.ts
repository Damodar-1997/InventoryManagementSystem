import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate'
import type { RandomBytes } from './bytes.ts'
import { LicenceError } from './list.ts'
import { DEFAULT_SCRYPT, lockBytesWithPassword, unlockBytesWithPassword, type ScryptSettings } from './secrets.ts'

/**
 * The shop package (design 10 §4.7a): the whole phone-only shop in one compressed file that can be imported on the
 * same phone or a new one. It is a normal ZIP file:
 *
 * - `manifest.json`: what the file is, when it was made, and the shop's name (not locked, so the app can tell at once).
 * - `README.txt`: a short note for anybody who opens the ZIP.
 * - `shop-data.locked`: a second ZIP (`about.json`, `tables/<table>.json`, `pictures/<id>.jpg`), compressed with
 *   deflate and then locked with the package password (scrypt + XChaCha20-Poly1305), because it holds the users'
 *   password hashes and the customers' details.
 *
 * Uses fflate (MIT) for the ZIP and deflate.
 */

export const PACKAGE_FORMAT = 'ims-shop-package'
export const PACKAGE_VERSION = 1
export const PACKAGE_MIN_PASSWORD = 8

export interface PackageManifest {
  format: typeof PACKAGE_FORMAT
  version: number
  createdAt: string
  shopName: string
}

export interface ShopPackageData {
  createdAt: string
  shop: { code: string; name: string }
  tables: Record<string, Record<string, unknown>[]>
  /** Product pictures by image id: JPEG bytes. */
  pictures: Record<string, Uint8Array>
}

const README = `Smart Inventory shop package

This file holds a whole shop: users, products, categories, stock, customers, bills and payments.
Open it in the Smart Inventory app: More -> Import package. You need the package password.
The shop's data (shop-data.locked) is compressed and locked with that password. Do not change this file.
`

const DATA_FILE = 'shop-data.locked'
const PICTURE = /^pictures\/([0-9a-f-]{36})\.jpg$/i
const TABLE = /^tables\/([a-z_]+)\.json$/

const notAPackage = () => new LicenceError('bad_format', 'This is not a shop package made by this app.')

export function packagePasswordProblem(password: string): string | null {
  return password.length < PACKAGE_MIN_PASSWORD ? `Use at least ${PACKAGE_MIN_PASSWORD} characters.` : null
}

/** Makes the package file. Pictures are stored as they are (JPEG is already compressed); the tables are deflated. */
export async function packShop(data: ShopPackageData, password: string, random: RandomBytes, settings: ScryptSettings = DEFAULT_SCRYPT): Promise<Uint8Array> {
  const problem = packagePasswordProblem(password)
  if (problem) throw new LicenceError('bad_entry', problem)
  const inner: Zippable = {
    'about.json': strToU8(JSON.stringify({ format: PACKAGE_FORMAT, version: PACKAGE_VERSION, createdAt: data.createdAt, shop: data.shop })),
  }
  for (const [table, rows] of Object.entries(data.tables)) {
    if (!/^[a-z_]+$/.test(table)) throw new Error(`Bad table name ${table}.`)
    inner[`tables/${table}.json`] = [strToU8(JSON.stringify(rows)), { level: 6 }]
  }
  for (const [imageId, bytes] of Object.entries(data.pictures)) {
    if (!/^[0-9a-f-]{36}$/i.test(imageId)) continue
    inner[`pictures/${imageId}.jpg`] = [bytes, { level: 0 }]
  }
  const locked = await lockBytesWithPassword(zipSync(inner), password, random, settings)
  const manifest: PackageManifest = { format: PACKAGE_FORMAT, version: PACKAGE_VERSION, createdAt: data.createdAt, shopName: data.shop.name }
  return zipSync({
    'manifest.json': [strToU8(JSON.stringify(manifest, null, 2)), { level: 6 }],
    'README.txt': [strToU8(README), { level: 6 }],
    // Locked bytes do not compress: stored as they are.
    [DATA_FILE]: [locked, { level: 0 }],
  })
}

function outerFiles(file: Uint8Array): Record<string, Uint8Array> {
  try {
    return unzipSync(file)
  } catch {
    throw notAPackage()
  }
}

function checkVersion(format: unknown, version: unknown) {
  if (format !== PACKAGE_FORMAT || typeof version !== 'number') throw notAPackage()
  if (version > PACKAGE_VERSION) throw new LicenceError('bad_format', 'This package was made by a newer app. Update this app first.')
}

/** Reads what the package says about itself, without the password. */
export function readPackageManifest(file: Uint8Array): PackageManifest {
  const files = outerFiles(file)
  const raw = files['manifest.json']
  if (!raw || !files[DATA_FILE]) throw notAPackage()
  let manifest: PackageManifest
  try {
    manifest = JSON.parse(strFromU8(raw)) as PackageManifest
  } catch {
    throw notAPackage()
  }
  checkVersion(manifest.format, manifest.version)
  return manifest
}

/** Opens the package with its password. Throws LicenceError: 'wrong_password' or 'bad_format'. */
export async function unpackShop(file: Uint8Array, password: string): Promise<ShopPackageData> {
  readPackageManifest(file)
  const inner = outerFiles(await unlockBytesWithPassword(outerFiles(file)[DATA_FILE]!, password))
  const aboutRaw = inner['about.json']
  if (!aboutRaw) throw notAPackage()
  const about = JSON.parse(strFromU8(aboutRaw)) as { format: unknown; version: unknown; createdAt: string; shop: { code: string; name: string } }
  checkVersion(about.format, about.version)

  const data: ShopPackageData = { createdAt: about.createdAt, shop: about.shop, tables: {}, pictures: {} }
  for (const [name, bytes] of Object.entries(inner)) {
    const table = TABLE.exec(name)
    if (table) {
      const rows = JSON.parse(strFromU8(bytes)) as unknown
      if (!Array.isArray(rows)) throw notAPackage()
      data.tables[table[1]!] = rows as Record<string, unknown>[]
      continue
    }
    const picture = PICTURE.exec(name)
    if (picture) data.pictures[picture[1]!.toLowerCase()] = bytes
  }
  return data
}
