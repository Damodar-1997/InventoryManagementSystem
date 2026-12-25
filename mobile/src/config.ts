/**
 * Where the mobile app finds the API. Set EXPO_PUBLIC_API_URL when starting Expo, e.g.
 *   $env:EXPO_PUBLIC_API_URL = "http://192.168.1.20:5080"; npm run start -w mobile
 * A phone cannot reach "localhost" on your PC: use the PC's LAN address, or 10.0.2.2 from the
 * Android emulator. Production builds point at the HTTPS domain served by Caddy.
 */
const DEFAULT_API_URL = 'http://10.0.2.2:5080'

export const apiBaseUrl = normalizeBaseUrl(process.env.EXPO_PUBLIC_API_URL ?? DEFAULT_API_URL)

export function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '')
}
