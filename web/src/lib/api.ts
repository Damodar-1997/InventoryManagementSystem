import { createApiClient } from '@ims/shared'

/**
 * Same-origin API client: in development the Vite dev server proxies /api and /health to
 * http://localhost:5080; in production Caddy serves the SPA and proxies to the API container.
 */
export const api = createApiClient({ baseUrl: '' })
