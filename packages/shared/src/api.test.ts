import { describe, expect, it, vi } from 'vitest'
import { ApiError, createApiClient } from './api.ts'

function jsonResponse(body: unknown, status = 200, contentType = 'application/json') {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': contentType } })
}

describe('createApiClient', () => {
  it('reads system info from the versioned API path', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ name: 'API', version: '1.0.0', healthCheck: 'database' }))
    const api = createApiClient({ baseUrl: 'https://example.test', fetch: fetchMock })

    await expect(api.getSystemInfo()).resolves.toMatchObject({ version: '1.0.0' })
    expect(fetchMock).toHaveBeenCalledWith('https://example.test/api/v1/system/info', expect.anything())
  })

  it('turns problem+json errors into ApiError with the stable code', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ title: 'Feature disabled', status: 403, code: 'feature_disabled' }, 403, 'application/problem+json'),
    )
    const api = createApiClient({ baseUrl: '', fetch: fetchMock })

    const error = await api.getJson('/api/v1/purchases').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).status).toBe(403)
    expect((error as ApiError).problem?.code).toBe('feature_disabled')
  })

  it('treats a 503 readiness answer as Unhealthy instead of throwing', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('Unhealthy', { status: 503 }))
    const api = createApiClient({ baseUrl: '', fetch: fetchMock })

    await expect(api.getHealth('ready')).resolves.toBe('Unhealthy')
  })
})
