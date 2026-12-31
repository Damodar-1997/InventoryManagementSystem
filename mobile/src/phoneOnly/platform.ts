import type { RandomBytes } from '@ims/shared/licence'
import Constants from 'expo-constants'
import * as Crypto from 'expo-crypto'
import { Share } from 'react-native'

/**
 * What the phone-only code needs from the phone (ADR 0020): random bytes, the app's version, the licence settings
 * built into the app, and the share box.
 */

export const randomBytes: RandomBytes = (length) => Crypto.getRandomBytes(length)

/** The version shops compare with the host's "new version" notice (app.json → expo.version). */
export const appVersion: string = Constants.expoConfig?.version ?? '0.0.0'

export interface LicenceConfig {
  /** The host's public signing key (hex). */
  publicKey: string
  /** The secret gist holding licences.json. */
  gistId: string
}

/**
 * mobile/app.json → expo.extra.licence. Empty until the host phone is set up and its values are copied in; until then
 * shop phones cannot be activated.
 */
export function licenceConfig(): LicenceConfig | null {
  const extra = (Constants.expoConfig?.extra ?? {}) as { licence?: Partial<LicenceConfig> }
  const publicKey = extra.licence?.publicKey?.trim() ?? ''
  const gistId = extra.licence?.gistId?.trim() ?? ''
  return /^[0-9a-f]{64}$/i.test(publicKey) && /^[0-9a-f]{20,40}$/i.test(gistId) ? { publicKey, gistId } : null
}

/**
 * mobile/app.json → expo.extra.mail.url: the app owner's mail helper (deploy/mail-worker, ADR 0028), which e-mails
 * shops their 6-digit codes. Empty: the e-mail ways are hidden.
 */
export function mailUrl(): string | null {
  const extra = (Constants.expoConfig?.extra ?? {}) as { mail?: { url?: string } }
  const url = extra.mail?.url?.trim().replace(/\/+$/, '') ?? ''
  return /^https:\/\/[^\s/]+(\/[^\s]*)?$/.test(url) ? url : null
}

/** Opens the phone's share box (WhatsApp, SMS, e-mail…) with a text. */
export async function shareText(message: string): Promise<void> {
  try {
    await Share.share({ message })
  } catch {
    // Closing the share box is not an error.
  }
}
