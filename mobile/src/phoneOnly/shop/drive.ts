import { AuthRequest, exchangeCodeAsync, refreshAsync, revokeAsync, TokenResponse } from 'expo-auth-session'
import Constants from 'expo-constants'
import * as SecureStore from 'expo-secure-store'
import * as WebBrowser from 'expo-web-browser'
import { ShopError } from './identity'

/**
 * Google sign-in and Google Drive for the shop's automatic backup (ADR 0027). The owner signs in once in the phone's
 * browser; the app keeps only a refresh token (SecureStore) and asks Google for a short access token when it needs
 * one. The app may see only the files it made itself (scope drive.file), never the rest of the owner's Drive.
 */

WebBrowser.maybeCompleteAuthSession()

const DISCOVERY = {
  authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenEndpoint: 'https://oauth2.googleapis.com/token',
  revocationEndpoint: 'https://oauth2.googleapis.com/revoke',
}
const SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/drive.file']
const DRIVE = 'https://www.googleapis.com/drive/v3'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3'
const REFRESH_KEY = 'ims.shop.drive.refresh'
const TIMEOUT = 60_000

/** mobile/app.json → expo.extra.google.androidClientId; empty until the app owner made the Google sign-in key. */
export function googleClientId(): string | null {
  const extra = (Constants.expoConfig?.extra ?? {}) as { google?: { androidClientId?: string } }
  const id = extra.google?.androidClientId?.trim() ?? ''
  return id.endsWith('.apps.googleusercontent.com') ? id : null
}

/** Google sends the sign-in back to the app through its own address (the Android package name as scheme). */
function redirectUri(): string {
  const id = Constants.expoConfig?.android?.package ?? 'com.sims.inventory'
  return `${id}:/oauthredirect`
}

function needClientId(): string {
  const id = googleClientId()
  if (!id) throw new ShopError('Google Drive is not ready in this app version. Ask the app owner for the newest app.')
  return id
}

let cached: { token: string; until: number } | null = null

/** Opens Google sign-in in the browser. Returns the account's e-mail. Throws when cancelled or refused. */
export async function signInToGoogle(): Promise<string> {
  const clientId = needClientId()
  const request = new AuthRequest({
    clientId,
    redirectUri: redirectUri(),
    scopes: SCOPES,
    usePKCE: true,
    // offline + consent: Google gives a refresh token, so later copies need no sign-in.
    extraParams: { access_type: 'offline', prompt: 'consent select_account' },
  })
  const result = await request.promptAsync(DISCOVERY)
  if (result.type !== 'success') {
    if (result.type === 'error') throw new ShopError(`Google did not sign you in: ${result.error?.message ?? result.params.error ?? 'unknown reason'}`)
    throw new ShopError('Google sign-in was closed.')
  }
  const tokens = await exchangeCodeAsync(
    { clientId, code: result.params.code ?? '', redirectUri: redirectUri(), extraParams: { code_verifier: request.codeVerifier ?? '' } },
    DISCOVERY,
  )
  if (!tokens.refreshToken) throw new ShopError('Google did not allow the app to keep you signed in. Try again.')
  await SecureStore.setItemAsync(REFRESH_KEY, tokens.refreshToken)
  keep(tokens)
  return googleEmail()
}

function keep(tokens: TokenResponse) {
  cached = { token: tokens.accessToken, until: tokens.issuedAt * 1000 + (tokens.expiresIn ?? 3000) * 1000 - 60_000 }
}

export async function signedInToGoogle(): Promise<boolean> {
  return !!(await SecureStore.getItemAsync(REFRESH_KEY))
}

/** Forgets the Google sign-in on this phone and tells Google to end it. The files in Drive stay. */
export async function signOutOfGoogle(): Promise<void> {
  const refresh = await SecureStore.getItemAsync(REFRESH_KEY)
  await SecureStore.deleteItemAsync(REFRESH_KEY)
  cached = null
  if (refresh) {
    try {
      await revokeAsync({ token: refresh, clientId: googleClientId() ?? undefined }, DISCOVERY)
    } catch {
      // Offline: the sign-in is forgotten here anyway.
    }
  }
}

async function accessToken(): Promise<string> {
  if (cached && Date.now() < cached.until) return cached.token
  const refresh = await SecureStore.getItemAsync(REFRESH_KEY)
  if (!refresh) throw new ShopError('Sign in to Google first.')
  try {
    keep(await refreshAsync({ clientId: needClientId(), refreshToken: refresh }, DISCOVERY))
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error)
    if (/invalid_grant/i.test(text)) throw new ShopError('Google ended the sign-in. Connect Google Drive again.')
    throw new ShopError('Could not reach Google. Check the internet.')
  }
  return cached!.token
}

async function google(url: string, init: RequestInit = {}): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT)
  let response: Response
  try {
    response = await fetch(url, { ...init, signal: controller.signal, headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${await accessToken()}` } })
  } catch (error) {
    if (error instanceof ShopError) throw error
    throw new ShopError('No internet. The copy is sent when the phone is online.')
  } finally {
    clearTimeout(timer)
  }
  if (response.status === 401) {
    cached = null
    throw new ShopError('Google ended the sign-in. Connect Google Drive again.')
  }
  if (response.status === 403 || response.status === 429) throw new ShopError('Google asks to wait a little. The copy is tried again later.')
  if (response.status === 404) throw new ShopError('The file was not found in Google Drive.')
  if (!response.ok) throw new ShopError(`Google Drive answered ${response.status}. Try again later.`)
  return response
}

export async function googleEmail(): Promise<string> {
  const response = await google('https://openidconnect.googleapis.com/v1/userinfo')
  const body = (await response.json()) as { email?: string }
  return body.email ?? ''
}

// ---- Drive files ----

export interface DriveFile {
  id: string
  name: string
  modifiedTime: string
  appProperties?: Record<string, string>
}

const escape = (value: string) => value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")

/** The app's own files with these appProperties (only files this app made are visible), newest first. */
export async function findDriveFiles(properties: Record<string, string>): Promise<DriveFile[]> {
  const q = [...Object.entries(properties).map(([k, v]) => `appProperties has { key='${escape(k)}' and value='${escape(v)}' }`), 'trashed = false'].join(' and ')
  const files: DriveFile[] = []
  let pageToken = ''
  do {
    const params = new URLSearchParams({ q, spaces: 'drive', pageSize: '1000', orderBy: 'modifiedTime desc', fields: 'nextPageToken, files(id, name, modifiedTime, appProperties)' })
    if (pageToken) params.set('pageToken', pageToken)
    const body = (await (await google(`${DRIVE}/files?${params}`)).json()) as { files?: DriveFile[]; nextPageToken?: string }
    files.push(...(body.files ?? []))
    pageToken = body.nextPageToken ?? ''
  } while (pageToken)
  return files
}

/** A folder the app made (found by its appProperties), made the first time; for example "SIMS backups". */
export async function driveFolder(name: string, appProperties: Record<string, string>, parentId?: string): Promise<string> {
  const found = await findDriveFiles(appProperties)
  if (found[0]) return found[0].id
  const response = await google(`${DRIVE}/files?fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', appProperties, ...(parentId ? { parents: [parentId] } : {}) }),
  })
  return ((await response.json()) as { id: string }).id
}

/**
 * Makes a file (no id) or replaces its contents (id). Text goes as it is; base64 content (pictures) is marked so, and
 * Google stores the bytes.
 */
export async function saveDriveFile(input: {
  id?: string
  name: string
  folderId?: string
  appProperties?: Record<string, string>
  mimeType: string
  content: string
  base64?: boolean
}): Promise<string> {
  const meta: Record<string, unknown> = { name: input.name, mimeType: input.mimeType }
  if (!input.id) {
    if (input.folderId) meta.parents = [input.folderId]
    if (input.appProperties) meta.appProperties = input.appProperties
  }
  // Google takes one-request uploads up to 5 MB; a bigger shop file goes in two steps (a resumable upload).
  if (!input.base64 && input.content.length > 4_000_000) {
    const start = await google(input.id ? `${UPLOAD}/files/${input.id}?uploadType=resumable&fields=id` : `${UPLOAD}/files?uploadType=resumable&fields=id`, {
      method: input.id ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': input.mimeType },
      body: JSON.stringify(meta),
    })
    const location = start.headers.get('Location') ?? start.headers.get('location')
    if (!location) throw new ShopError('Google Drive did not start the upload. Try again later.')
    const done = await google(location, { method: 'PUT', headers: { 'Content-Type': input.mimeType }, body: input.content })
    return ((await done.json()) as { id: string }).id
  }
  const boundary = `ims${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`
  const body = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(meta),
    `--${boundary}`,
    `Content-Type: ${input.mimeType}`,
    ...(input.base64 ? ['Content-Transfer-Encoding: base64'] : []),
    '',
    input.content,
    `--${boundary}--`,
    '',
  ].join('\r\n')
  const url = input.id ? `${UPLOAD}/files/${input.id}?uploadType=multipart&fields=id` : `${UPLOAD}/files?uploadType=multipart&fields=id`
  const response = await google(url, { method: input.id ? 'PATCH' : 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body })
  return ((await response.json()) as { id: string }).id
}

export async function readDriveText(id: string): Promise<string> {
  return (await google(`${DRIVE}/files/${id}?alt=media`)).text()
}

export async function readDriveBytes(id: string): Promise<Uint8Array> {
  return new Uint8Array(await (await google(`${DRIVE}/files/${id}?alt=media`)).arrayBuffer())
}

export async function deleteDriveFile(id: string): Promise<void> {
  try {
    await google(`${DRIVE}/files/${id}`, { method: 'DELETE' })
  } catch (error) {
    // Already gone is fine.
    if (!(error instanceof ShopError && /not found/.test(error.message))) throw error
  }
}
