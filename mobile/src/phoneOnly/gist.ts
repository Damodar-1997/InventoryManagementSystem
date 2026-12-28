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
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }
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

/** The text of licences.json; a large file comes in full from its raw link. */
async function fileText(gist: unknown): Promise<string | null> {
  const file = (gist as { files?: Record<string, GistFile> }).files?.[LICENCE_FILE]
  if (!file) return null
  if (!file.truncated && typeof file.content === 'string') return file.content
  if (!file.raw_url) return null
  try {
    const response = await fetch(file.raw_url)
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
