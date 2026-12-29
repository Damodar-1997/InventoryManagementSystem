import { ApiError, createApiClient, type MeContext } from '@ims/shared'
import { auth } from './auth'
import { rememberFetch } from './remember'
import { meContextKey, queryClient } from './queryClient'

/**
 * Same-origin API client: in development the Vite dev server proxies /api and /health to
 * http://localhost:5080; in production Caddy serves the SPA and proxies to the API container.
 * A 401 triggers one silent refresh from the HttpOnly cookie, then the request is retried.
 */
export const api = createApiClient({
  baseUrl: '',
  fetch: rememberFetch,
  getAccessToken: () => auth.accessToken,
  onUnauthorized: () => auth.refresh(),
  onResponse: (response) => {
    // A newer context version means features or permissions changed: rebuild menus and guards.
    const version = Number(response.headers.get('X-Context-Version'))
    if (!Number.isFinite(version) || version <= 0) return
    const known = queryClient.getQueryData<MeContext>(meContextKey)?.contextVersion
    // Skip while a reload runs: its own answer carries the header before the cache holds the new context.
    if (known === undefined || version <= known || queryClient.isFetching({ queryKey: meContextKey }) > 0) return
    void queryClient.invalidateQueries({ queryKey: meContextKey })
  },
})

const friendly: Record<string, string> = {
  feature_disabled: 'This feature is not enabled for your business.',
  permission_denied: 'You do not have permission to do this.',
  tenant_inactive: 'This business account is not active. Contact support.',
  not_found: 'It was not found. It may have been removed, or it belongs to another business.',
  too_many_requests: 'Too many attempts. Wait a minute and try again.',
}

/** A message for the user. Prefers the server's own explanation; adds the details of a rejected password. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status >= 500 && !error.problem?.detail) return 'The server is not available right now. Try again in a moment.'
    const detail = error.problem?.detail
    const errors = error.problem?.errors
    const list = Array.isArray(errors) ? errors.join(' ') : ''
    const base = (error.code && !detail ? friendly[error.code] : undefined) ?? detail ?? friendly[error.code ?? ''] ?? error.message
    return list ? `${base} ${list}` : base
  }
  if (error instanceof TypeError) return 'Cannot reach the server. Check your connection and try again.'
  return error instanceof Error ? error.message : 'Something went wrong.'
}

export function errorCode(error: unknown): string | undefined {
  return error instanceof ApiError ? error.code : undefined
}
