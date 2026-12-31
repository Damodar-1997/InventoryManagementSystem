import { LicenceError, verifyList, type LicenceList } from '@ims/shared/licence'

/**
 * The licence list in the host's secret gist (design 10 §3.1). Shops read it through the GitHub API without a key: the
 * API always gives the newest version, unlike the cached raw link. Only the host writes, with its gists-only key.
 */
const API = 'https://api.github.com/gists'
export const LICENCE_FILE = 'licences.json'
const TIMEOUT = 15_000

export class GistError extends Error {
  constructor(
    public readonly kind: 'offline' | 'not_found' | 'denied' | 'limited' | 'failed',
    message: string,
  ) {
    super(message)
    this.name = 'GistError'
  }
}

async function call(path: string, init: RequestInit & { token?: string } = {}): Promise<unknown> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT)
  // no-cache: GitHub lets copies be kept for 60 seconds, and the phone's HTTP cache keeps them. A shop activated right
  // after the host added it would then get the list without it ("not known"), so always ask GitHub again.
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Cache-Control': 'no-cache' }
  if (init.token) headers.Authorization = `Bearer ${init.token}`
  if (init.body) headers['Content-Type'] = 'application/json'
  let response: Response
  try {
    response = await fetch(`${API}${path}`, { method: init.method ?? 'GET', body: init.body, headers, signal: controller.signal })
  } catch {
    throw new GistError('offline', 'No internet. Connect to the internet and try again.')
  } finally {
    clearTimeout(timer)
  }
  if (response.status === 404) throw new GistError('not_found', 'The licence list was not found.')
  if (response.status === 401) throw new GistError('denied', `GitHub did not accept the key. Check that it is right and may edit gists.${await githubSays(response)}`)
  if (response.status === 403 || response.status === 429) {
    const limited = response.headers.get('x-ratelimit-remaining') === '0' || response.status === 429
    if (limited) throw new GistError('limited', 'GitHub asks to wait a little. Try again in an hour.')
    throw new GistError('denied', `GitHub refused this. Check that the key may edit gists.${await githubSays(response)}`)
  }
  if (!response.ok) throw new GistError('failed', `GitHub answered ${response.status}. Try again later.${await githubSays(response)}`)
  return response.json()
}

/** GitHub's own reason (its "message"), added to the error so the app owner can see what to change. */
async function githubSays(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown }
    const message = typeof body.message === 'string' ? body.message.slice(0, 200) : ''
    return message ? `\n\nGitHub says (${response.status}): ${message}` : `\n\nGitHub answered ${response.status}.`
  } catch {
    return `\n\nGitHub answered ${response.status}.`
  }
}

interface GistFile {
  content?: string
  truncated?: boolean
  raw_url?: string
}

/** The text of one file of a gist (licences.json by default); a large file comes in full from its raw link. */
async function fileText(gist: unknown, name = LICENCE_FILE): Promise<string | null> {
  const file = (gist as { files?: Record<string, GistFile> }).files?.[name]
  if (!file) return null
  if (!file.truncated && typeof file.content === 'string') return file.content
  if (!file.raw_url) return null
  try {
    const response = await fetch(file.raw_url, { headers: { 'Cache-Control': 'no-cache' } })
    return response.ok ? await response.text() : null
  } catch {
    throw new GistError('offline', 'No internet. Connect to the internet and try again.')
  }
}

/** Reads and checks the list. Throws GistError, or LicenceError when the list is not signed by the app owner. */
export async function readLicenceList(gistId: string, publicKey: string, token?: string): Promise<LicenceList> {
  const text = await fileText(await call(`/${gistId}`, { token }))
  if (!text) throw new GistError('not_found', 'The licence list was not found.')
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw new LicenceError('bad_format', 'The licence list is not in the expected form.')
  }
  return verifyList(json, publicKey)
}

/** The host's first set-up: a new secret gist. Returns its id. */
export async function createLicenceGist(token: string, list: LicenceList): Promise<string> {
  const gist = (await call('', {
    method: 'POST',
    token,
    body: JSON.stringify({ description: 'Smart Inventory licences', public: false, files: { [LICENCE_FILE]: { content: JSON.stringify(list, null, 1) } } }),
  })) as { id?: string }
  if (!gist.id) throw new GistError('failed', 'GitHub did not return the new gist.')
  return gist.id
}

export async function writeLicenceList(gistId: string, token: string, list: LicenceList): Promise<void> {
  await call(`/${gistId}`, { method: 'PATCH', token, body: JSON.stringify({ files: { [LICENCE_FILE]: { content: JSON.stringify(list, null, 1) } } }) })
}

// ---- The host's backup on GitHub (ADR 0026) ----

/**
 * The locked host backup lives in its own secret gist, never in the licence gist: the licence gist's id is built into
 * every shop's app, while this gist's id is known only to the host's GitHub account. The text is locked with the
 * backup password before it leaves the phone.
 */
export const HOST_BACKUP_FILE = 'ims-host-backup.txt'

/**
 * The gist's description names the start of the signing key's public half (not secret), so the copy that belongs to
 * the key an app was built with can be found without opening every copy.
 */
function backupDescription(publicKey: string): string {
  return `Smart Inventory app owner backup (locked) key ${publicKey.slice(0, 16)}`
}

export async function createBackupGist(token: string, locked: string, publicKey: string): Promise<string> {
  const gist = (await call('', {
    method: 'POST',
    token,
    body: JSON.stringify({ description: backupDescription(publicKey), public: false, files: { [HOST_BACKUP_FILE]: { content: locked } } }),
  })) as { id?: string }
  if (!gist.id) throw new GistError('failed', 'GitHub did not return the new gist.')
  return gist.id
}

export async function writeBackupGist(gistId: string, token: string, locked: string, publicKey: string): Promise<void> {
  await call(`/${gistId}`, { method: 'PATCH', token, body: JSON.stringify({ description: backupDescription(publicKey), files: { [HOST_BACKUP_FILE]: { content: locked } } }) })
}

export interface BackupGist {
  id: string
  updatedAt: string
  /** The key start named in the description, or null for a copy made before descriptions named it. */
  keyStart: string | null
}

/** The host backups among the GitHub account's own gists (secret ones included), newest first. */
export async function listBackupGists(token: string): Promise<BackupGist[]> {
  const found: BackupGist[] = []
  for (let page = 1; page <= 5; page++) {
    const gists = (await call(`?per_page=100&page=${page}`, { token })) as { id?: string; updated_at?: string; description?: string | null; files?: Record<string, unknown> }[]
    for (const gist of gists) {
      if (!gist.id || !gist.files?.[HOST_BACKUP_FILE]) continue
      const keyStart = /key ([0-9a-f]{16})$/i.exec(gist.description ?? '')?.[1]?.toLowerCase() ?? null
      found.push({ id: gist.id, updatedAt: gist.updated_at ?? '', keyStart })
    }
    if (gists.length < 100) break
  }
  return found.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

/** The locked text of one host backup gist, or null when it has none. */
export async function readBackupGist(token: string, id: string): Promise<string | null> {
  return fileText(await call(`/${id}`, { token }), HOST_BACKUP_FILE)
}
