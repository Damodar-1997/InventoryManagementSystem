/**
 * A small fetch client used by both the web and mobile apps. Contract types live in contracts.ts.
 */

/** GET /api/v1/system/info */
export interface SystemInfo {
  name: string
  version: string
  healthCheck: string
}

/** Health endpoints answer with a single status word. */
export type HealthStatus = 'Healthy' | 'Degraded' | 'Unhealthy'

/** RFC 9457 problem details, as returned by the API for every error. */
export interface ProblemDetails {
  type?: string
  title?: string
  status?: number
  detail?: string
  /** Stable machine-readable code, e.g. feature_disabled, permission_denied. */
  code?: string
  errors?: Record<string, string[]> | string[]
  [extension: string]: unknown
}

export class ApiError extends Error {
  readonly status: number
  readonly problem: ProblemDetails | undefined

  constructor(status: number, problem?: ProblemDetails) {
    super(problem?.detail ?? problem?.title ?? `Request failed with status ${status}`)
    this.name = 'ApiError'
    this.status = status
    this.problem = problem
  }

  /** The API's machine-readable error code, if any. */
  get code(): string | undefined {
    return this.problem?.code
  }
}

export interface ApiClientOptions {
  /** '' for same-origin (web behind Caddy or the Vite proxy); a full origin for mobile. */
  baseUrl: string
  fetch?: typeof fetch
  /** Current access token, sent as a Bearer header. */
  getAccessToken?: () => string | null | undefined
  /**
   * Called once when an authenticated request gets 401. Return true after obtaining a new access token to retry the
   * request, false to give up (the caller then shows the sign-in screen).
   */
  onUnauthorized?: () => Promise<boolean>
  /** Sees every response, e.g. to read X-Context-Version. */
  onResponse?: (response: Response) => void
}

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE'

/**
 * A 401 from the token check (expired token, ended session) has no error code; a 401 that an endpoint returns on
 * purpose (e.g. a wrong current password) has one. Only the first is worth a refresh and retry: retrying the second
 * would repeat a failed password attempt.
 */
async function isExpiredToken(response: Response): Promise<boolean> {
  if (!response.headers.get('content-type')?.includes('json')) return true
  const problem = (await response.clone().json().catch(() => undefined)) as ProblemDetails | undefined
  return !problem?.code || problem.code === 'unauthenticated'
}

// Resolved on every call (not captured once) so polyfills and test spies installed later still apply.
const defaultFetch: typeof fetch = (input, init) => globalThis.fetch(input, init)

export function createApiClient({ baseUrl, fetch: fetchImpl = defaultFetch, getAccessToken, onUnauthorized, onResponse }: ApiClientOptions) {
  async function request(path: string, init?: RequestInit, retried = false): Promise<Response> {
    const token = getAccessToken?.()
    const response = await fetchImpl(`${baseUrl}${path}`, {
      credentials: 'include',
      ...init,
      headers: {
        Accept: 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...init?.headers,
      },
    })
    onResponse?.(response)
    if (response.status === 401 && token && !retried && onUnauthorized && (await isExpiredToken(response)) && (await onUnauthorized())) {
      return request(path, init, true)
    }

    if (!response.ok) {
      let problem: ProblemDetails | undefined
      if (response.headers.get('content-type')?.includes('json')) {
        problem = (await response.json().catch(() => undefined)) as ProblemDetails | undefined
      }
      throw new ApiError(response.status, problem)
    }
    return response
  }

  async function getJson<T>(path: string, init?: RequestInit): Promise<T> {
    return (await (await request(path, init)).json()) as T
  }

  /** Sends JSON and returns the JSON answer (undefined for 204 No Content). */
  async function send<T = void>(method: HttpMethod, path: string, body?: unknown, init?: RequestInit): Promise<T> {
    const response = await request(path, {
      ...init,
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...init?.headers },
    })
    if (response.status === 204) return undefined as T
    const text = await response.text()
    return (text ? JSON.parse(text) : undefined) as T
  }

  /** Sends a multipart form (file uploads) and returns the JSON answer. The browser sets the boundary header. */
  async function upload<T>(method: HttpMethod, path: string, form: FormData, init?: RequestInit): Promise<T> {
    const response = await request(path, { ...init, method, body: form })
    return (await response.json()) as T
  }

  /** Downloads a file, e.g. a product image, as a Blob (pass it to URL.createObjectURL). */
  async function getBlob(path: string, init?: RequestInit): Promise<Blob> {
    return (await request(path, { ...init, headers: { Accept: '*/*', ...init?.headers } })).blob()
  }

  /** Downloads a file with the name the server gives it (Content-Disposition), e.g. an export. */
  async function getFile(path: string, init?: RequestInit): Promise<{ blob: Blob; fileName: string | null }> {
    const response = await request(path, { ...init, headers: { Accept: '*/*', ...init?.headers } })
    return { blob: await response.blob(), fileName: fileNameFrom(response.headers.get('content-disposition')) }
  }

  /** Readiness never throws: a 503 is a valid answer ("Unhealthy"). */
  async function getHealth(kind: 'live' | 'ready', init?: RequestInit): Promise<HealthStatus> {
    const response = await fetchImpl(`${baseUrl}/health/${kind}`, { ...init, headers: { Accept: 'text/plain' } })
    const text = (await response.text()).trim()
    return text === 'Healthy' || text === 'Degraded' ? text : 'Unhealthy'
  }

  function getSystemInfo(init?: RequestInit): Promise<SystemInfo> {
    return getJson<SystemInfo>('/api/v1/system/info', init)
  }

  return { getJson, send, upload, getBlob, getFile, getHealth, getSystemInfo }
}

export type ApiClient = ReturnType<typeof createApiClient>

/** Builds a query string from defined, non-empty values: `?page=2&search=abc`. */
export function toQuery(params: Record<string, string | number | boolean | null | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

/** The file name in a Content-Disposition header: filename*=UTF-8''… wins over filename="…". */
export function fileNameFrom(header: string | null): string | null {
  if (!header) return null
  const encoded = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header)
  if (encoded?.[1]) {
    try {
      return decodeURIComponent(encoded[1].trim())
    } catch {
      // fall through to the plain name
    }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(header)
  return plain?.[1]?.trim() ?? null
}
