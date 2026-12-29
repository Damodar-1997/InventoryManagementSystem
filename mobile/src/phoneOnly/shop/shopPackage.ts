import type { MeContext } from '@ims/shared'
import { LicenceError, packagePasswordProblem, packShop, readPackageManifest, unpackShop, type PackageManifest, type ShopPackageData } from '@ims/shared/licence'
import { File, Paths } from 'expo-file-system'
import * as Sharing from 'expo-sharing'
import { uuidv7 } from '../../ids'
import { localPlace } from '../../localApi'
import { randomBytes } from '../platform'
import { requirePermission } from './admin'
import { pictureIds, readShopTables, replaceShopData } from './backup'
import { shopDatabase } from './db'
import { pictureFile } from './engine/catalog'
import { localDate } from './engine/support'
import { ShopError, shopBusiness } from './identity'

/**
 * Export package / Import package (design 10 §4.7a): the whole shop (users, roles, products, categories, stock,
 * customers, bills, payments, staff phones and product pictures) in one compressed ZIP file, locked with a password
 * chosen at export. Importing it on this phone or a new one replaces everything there. Who may do it is decided by
 * the permissions shop.package.export and shop.package.import.
 */

export const EXPORT_PERMISSION = 'shop.package.export'
export const IMPORT_PERMISSION = 'shop.package.import'

export { packagePasswordProblem }

const toShopError = (e: unknown): never => {
  if (e instanceof LicenceError) throw new ShopError(e.code === 'wrong_password' ? 'The package password is wrong, or the file was changed.' : e.message)
  throw e
}

/** Only the owner's phone holds the whole shop: staff phones cannot export or import (design 11 §6). */
function onOwnerPhone() {
  const place = localPlace()
  if (place && place !== 'main') throw new ShopError('Change this on the owner’s phone.')
}

async function audit(userId: string | null, action: string, details: Record<string, unknown>) {
  await (await shopDatabase()).runAsync('INSERT INTO audit_log (id, at, user_id, action, details) VALUES (?, ?, ?, ?, ?)', uuidv7(), new Date().toISOString(), userId, action, JSON.stringify(details))
}

export interface ExportResult {
  fileName: string
  sizeKb: number
  shared: boolean
}

/** Makes the package and opens the phone's share screen (Drive, WhatsApp to yourself, Quick Share…). */
export async function exportPackage(actor: MeContext, password: string): Promise<ExportResult> {
  requirePermission(actor, EXPORT_PERMISSION)
  onOwnerPhone()
  const problem = packagePasswordProblem(password)
  if (problem) throw new ShopError(problem)
  const business = await shopBusiness()
  if (!business) throw new ShopError('This shop is not set up.')

  const pictures: Record<string, Uint8Array> = {}
  for (const imageId of await pictureIds()) pictures[imageId] = await pictureFile(imageId).bytes()
  const data: ShopPackageData = { createdAt: new Date().toISOString(), shop: { code: business.code, name: business.displayName }, tables: await readShopTables(), pictures }
  const bytes = await packShop(data, password, randomBytes).catch(toShopError)

  const fileName = `shop-package-${business.code}-${localDate()}.zip`
  const file = new File(Paths.cache, fileName)
  if (file.exists) file.delete()
  file.create()
  await file.write(bytes)
  await audit(actor.user.id, 'shop.package_exported', { fileName, bytes: bytes.length })

  let shared = false
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(file.uri, { mimeType: 'application/zip', dialogTitle: 'Save the shop package', UTI: 'public.zip-archive' })
    shared = true
  }
  return { fileName, sizeKb: Math.ceil(bytes.length / 1024), shared }
}

export interface PickedPackage {
  name: string
  bytes: Uint8Array
  manifest: PackageManifest
}

/** Lets the person choose a package file; null when they cancel. Says at once if it is not a package. */
export async function pickPackageFile(): Promise<PickedPackage | null> {
  const picked = await File.pickFileAsync({ mimeTypes: ['application/zip', 'application/octet-stream', '*/*'] })
  if (picked.canceled) return null
  const bytes = await picked.result.bytes()
  let manifest: PackageManifest
  try {
    manifest = readPackageManifest(bytes)
  } catch (e) {
    return toShopError(e)
  }
  return { name: picked.result.name, bytes, manifest }
}

/** Opens the package with its password, to show what it holds before importing. */
export async function openPackage(picked: PickedPackage, password: string): Promise<ShopPackageData> {
  return unpackShop(picked.bytes, password).catch(toShopError)
}

export function packageSummary(data: ShopPackageData) {
  const count = (table: string) => data.tables[table]?.length ?? 0
  return {
    shopName: data.shop.name,
    shopCode: data.shop.code,
    createdAt: data.createdAt,
    users: count('users'),
    products: count('products'),
    categories: count('categories'),
    customers: count('customers'),
    bills: count('invoices'),
    pictures: Object.keys(data.pictures).length,
  }
}

/**
 * Replaces everything on this phone with the package. In a running shop the person needs shop.package.import; on a
 * new phone that is not set up yet (no users), whoever has the package and its password may import it, as with a
 * backup. Everybody signs in again afterwards, with the passwords in the package.
 */
export async function importPackage(actor: MeContext | null, data: ShopPackageData): Promise<void> {
  onOwnerPhone()
  const business = await shopBusiness()
  if (business) {
    if (!actor) throw new ShopError('Sign in first.')
    requirePermission(actor, IMPORT_PERMISSION)
  }
  if (!data.tables.users?.length || !data.tables.meta?.length) throw new ShopError('This package has no shop in it.')
  await replaceShopData(data.tables, data.pictures)
  await audit(actor?.user.id ?? null, 'shop.package_imported', { shop: data.shop.name, made: data.createdAt })
}
