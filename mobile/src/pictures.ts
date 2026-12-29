import type { ProductDetail } from '@ims/shared'
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator'
import * as ImagePicker from 'expo-image-picker'
import { api } from './session'
import { deleteCacheFile } from './storageCleanup'

export type PictureSource = 'camera' | 'library'

/**
 * How pictures are kept small without looking worse (design 10 §4.9): at most 1080 px on the longest side (as wide as
 * a phone screen, so a product shown full width is still sharp), saved as WebP at quality 0.8. WebP keeps the same
 * look as a JPEG in about half the bytes: a product picture is about 60 to 120 KB instead of 200 to 300 KB.
 */
export const pictureMaxSide = 1080
export const pictureQuality = 0.8

/** Makes a picture small: resized to at most pictureMaxSide and saved as WebP. Returns the new file's uri. */
export async function compactPicture(uri: string, width: number, height: number): Promise<string> {
  const context = ImageManipulator.manipulate(uri)
  try {
    if (Math.max(width, height) > pictureMaxSide) context.resize(width >= height ? { width: pictureMaxSide } : { height: pictureMaxSide })
    const image = await context.renderAsync()
    try {
      const saved = await image.saveAsync({ compress: pictureQuality, format: SaveFormat.WEBP })
      return saved.uri
    } finally {
      // Frees the picture's memory at once (low-memory phones), instead of waiting for the garbage collector.
      image.release()
    }
  } finally {
    context.release()
  }
}

/**
 * Takes a photo or chooses one from the phone, cropped square like the tiles, and makes it small (compactPicture).
 * Null when the person cancels. Throws with a plain sentence when the phone refuses access.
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
  try {
    return await compactPicture(asset.uri, asset.width, asset.height)
  } finally {
    // The full-size photo the picker kept in the cache (often several MB) is not needed: only the small copy is kept.
    deleteCacheFile(asset.uri)
  }
}

/** Uploads a picture from the phone as the product's picture (replacing the old one). */
export async function uploadPicture(productId: string, uri: string): Promise<ProductDetail> {
  const form = new FormData()
  // React Native sends a file from its uri; the web type has no such shape.
  form.append('file', { uri, name: 'product.webp', type: 'image/webp' } as unknown as Blob)
  return api.upload<ProductDetail>('PUT', `/api/v1/products/${productId}/image`, form)
}

/** Uploads a picture from the phone as a business's logo (Super Admin, when creating a business). */
export async function uploadBusinessLogo(tenantId: string, uri: string): Promise<void> {
  const form = new FormData()
  form.append('file', { uri, name: 'logo.webp', type: 'image/webp' } as unknown as Blob)
  await api.upload('PUT', `/api/v1/platform/tenants/${tenantId}/logo`, form)
}
