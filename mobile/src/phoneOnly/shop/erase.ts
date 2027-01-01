import { Directory, Paths } from 'expo-file-system'
import * as SecureStore from 'expo-secure-store'
import { deleteShopDatabase } from './db'

/**
 * Removes the shop from this phone: its database (users, bills, products, licence, settings), its pictures and the
 * keys kept for it. Used before a different shop is activated on the same phone, so nothing of the old shop (above
 * all its users and passwords) carries into the new one. The phone's own code, the app owner side and the server
 * sign-in stay.
 */
export async function eraseShopFromPhone(): Promise<void> {
  // Google: forget (and, when online, cancel) the old shop's Drive sign-in, so its backups are not mixed with the new
  // shop's. Loaded here, not at the top: drive.ts reaches licence.ts (which uses this file) through identity.ts.
  const { signOutOfGoogle } = await import('./drive')
  await signOutOfGoogle().catch(() => undefined)
  for (const key of ['ims.shop.session', 'ims.shop.activationCode', 'ims.shop.drive.password', 'ims.shop.phoneKey', 'ims.shop.picturesShrunk']) {
    await SecureStore.deleteItemAsync(key).catch(() => undefined)
  }
  await deleteShopDatabase()
  // The same folder as engine/catalog.ts pictureFolder() (not imported here, to keep the licence code free of the engine).
  const pictures = new Directory(Paths.document, 'shop-pictures')
  try {
    if (pictures.exists) pictures.delete()
  } catch {
    // A picture left behind is only space; the new shop never points at it.
  }
}
