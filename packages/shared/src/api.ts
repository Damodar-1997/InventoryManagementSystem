/**
 * API contracts and a small fetch client used by both the web and mobile apps.
 * From Phase 1 the contract types are generated from the API's OpenAPI document.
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
  errors?: Record<string, string[]>
}

export class ApiError extends Error {
  readonly status: number
  readonly problem: ProblemDetails | undefined

  constructor(status: number, problem?: ProblemDetails) {
    super(problem?.title ?? `Request failed with status ${status}`)
    this.name = 'ApiError'
    this.status = status
    this.problem = problem
  }
}

export interface ApiClientOptions {
  /** '' for same-origin (web behind Caddy or the Vite proxy); a full origin for mobile. */
  baseUrl: string
  fetch?: typeof fetch
}

// Resolved on every call (not captured once) so polyfills and test spies installed later still apply.
const defaultFetch: typeof fetch = (input, init) => globalThis.fetch(input, init)

export function createApiClient({ baseUrl, fetch: fetchImpl = defaultFetch }: ApiClientOptions) {
  async function request(path: string, init?: RequestInit): Promise<Response> {
    const response = await fetchImpl(`${baseUrl}${path}`, {
      credentials: 'include',
      ...init,
      headers: { Accept: 'application/json', ...init?.headers },
    })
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

  /** Readiness never throws: a 503 is a valid answer ("Unhealthy"). */
  async function getHealth(kind: 'live' | 'ready', init?: RequestInit): Promise<HealthStatus> {
    const response = await fetchImpl(`${baseUrl}/health/${kind}`, { ...init, headers: { Accept: 'text/plain' } })
    const text = (await response.text()).trim()
    return text === 'Healthy' || text === 'Degraded' ? text : 'Unhealthy'
  }

  function getSystemInfo(init?: RequestInit): Promise<SystemInfo> {
    return getJson<SystemInfo>('/api/v1/system/info', init)
  }

  return { getJson, getHealth, getSystemInfo }
}

export type ApiClient = ReturnType<typeof createApiClient>
