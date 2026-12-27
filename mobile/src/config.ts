import Constants from 'expo-constants'

/**
 * Where the mobile app finds the API.
 * 1. EXPO_PUBLIC_API_URL when set: the "phone" launch profile sets it to this PC's Wi-Fi address.
 * 2. Otherwise, during development, the PC that serves the app to Expo Go (the same address, port 5080).
 * 3. Otherwise the Android emulator's address for the PC (10.0.2.2).
 * A phone cannot reach "localhost" on the PC. Production builds point at the HTTPS domain served by Caddy.
 */
const API_PORT = 5080

export const apiBaseUrl = normalizeBaseUrl(process.env.EXPO_PUBLIC_API_URL || devServerApiUrl() || `http://10.0.2.2:${API_PORT}`)

export function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '')
}

/** "192.168.0.3:8081" (the Expo dev server) → "http://192.168.0.3:5080". */
export function apiUrlFromHostUri(hostUri: string | null | undefined): string | null {
  const host = hostUri?.split('/')[0]?.replace(/:\d+$/, '')
  if (!host || host === 'localhost' || host === '127.0.0.1') return null
  return `http://${host}:${API_PORT}`
}

function devServerApiUrl(): string | null {
  return __DEV__ ? apiUrlFromHostUri(Constants.expoConfig?.hostUri) : null
}
