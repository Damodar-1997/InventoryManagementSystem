import type { ProductDetail } from '@ims/shared'
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator'
import * as ImagePicker from 'expo-image-picker'
import { api } from './session'

export type PictureSource = 'camera' | 'library'

/** The longest side of an uploaded picture: sharp on a tile, and far under the server's 2 MB limit. */
const maxSide = 1200

/**
 * Takes a photo or chooses one from the phone, cropped square like the tiles, and makes it small enough to upload (a
 * JPEG at most 1200 px wide). Null when the person cancels. Throws with a plain sentence when the phone refuses access.
 */
export async function pickPicture(source: PictureSource): Promise<string | null> {
  const permission = source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync()
  if (!permission.granted) {
    throw new Error(source === 'camera' ? 'Allow the camera for this app in the phone settings to take a picture.' : 'Allow photos for this app in the phone settings to choose a picture.')
  }
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 1 }
  const result = source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options)
  const asset = result.canceled ? undefined : result.assets[0]
  if (!asset) return null

  const context = ImageManipulator.manipulate(asset.uri)
  const big = Math.max(asset.width, asset.height) > maxSide
  const sized = big ? context.resize(asset.width >= asset.height ? { width: maxSide } : { height: maxSide }) : context
  const image = await sized.renderAsync()
  const saved = await image.saveAsync({ compress: 0.75, format: SaveFormat.JPEG })
  return saved.uri
}

/** Uploads a picture from the phone as the product's picture (replacing the old one). */
export async function uploadPicture(productId: string, uri: string): Promise<ProductDetail> {
  const form = new FormData()
  // React Native sends a file from its uri; the web type has no such shape.
  form.append('file', { uri, name: 'product.jpg', type: 'image/jpeg' } as unknown as Blob)
  return api.upload<ProductDetail>('PUT', `/api/v1/products/${productId}/image`, form)
}

/** Uploads a picture from the phone as a business's logo (Super Admin, when creating a business). */
export async function uploadBusinessLogo(tenantId: string, uri: string): Promise<void> {
  const form = new FormData()
  form.append('file', { uri, name: 'logo.jpg', type: 'image/jpeg' } as unknown as Blob)
  await api.upload('PUT', `/api/v1/platform/tenants/${tenantId}/logo`, form)
}
