import { fromBase64Url, toBase64Url } from '@ims/shared/licence'
import { requireOptionalNativeModule } from 'expo'

interface FastKdfNative {
  pbkdf2Sha256(password: string, salt: string, rounds: number, length: number): Promise<string>
}

/** The native module, or null where it is not built in (Expo Go, web). */
const native = requireOptionalNativeModule<FastKdfNative>('FastKdf')

// The native side speaks plain base64 (with + / and = padding); @ims/shared has the URL-safe kind.
const toBase64 = (bytes: Uint8Array) => {
  const url = toBase64Url(bytes).replace(/-/g, '+').replace(/_/g, '/')
  return url + '='.repeat((4 - (url.length % 4)) % 4)
}
const fromBase64 = (text: string) => fromBase64Url(text.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''))

/** PBKDF2-HMAC-SHA256 by the phone's own crypto, or null when this app build has no native module. */
export const nativePbkdf2Sha256 = native
  ? async (password: Uint8Array, salt: Uint8Array, rounds: number, length: number): Promise<Uint8Array> =>
      fromBase64(await native.pbkdf2Sha256(toBase64(password), toBase64(salt), rounds, length))
  : null
