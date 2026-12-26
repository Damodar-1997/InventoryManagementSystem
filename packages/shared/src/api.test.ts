import { describe, expect, it, vi } from 'vitest'
import { ApiError, createApiClient, toQuery } from './api.ts'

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

  it('sends the access token and retries once after a successful refresh', async () => {
    let token = 'old'
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(jsonResponse({ ok: true }))
    const onUnauthorized = vi.fn(async () => {
      token = 'new'
      return true
    })
    const api = createApiClient({ baseUrl: '', fetch: fetchMock, getAccessToken: () => token, onUnauthorized })

    await expect(api.getJson('/api/v1/me/context')).resolves.toEqual({ ok: true })
    expect(onUnauthorized).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]![1].headers.Authorization).toBe('Bearer old')
    expect(fetchMock.mock.calls[1]![1].headers.Authorization).toBe('Bearer new')
  })

  it('gives up after one failed refresh', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 401 }))
    const api = createApiClient({ baseUrl: '', fetch: fetchMock, getAccessToken: () => 't', onUnauthorized: async () => false })

    await expect(api.getJson('/x')).rejects.toMatchObject({ status: 401 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not refresh and retry a 401 the endpoint returned on purpose (e.g. wrong current password)', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ status: 401, code: 'invalid_credentials', detail: 'Wrong password' }, 401, 'application/problem+json'))
    const onUnauthorized = vi.fn(async () => true)
    const api = createApiClient({ baseUrl: '', fetch: fetchMock, getAccessToken: () => 't', onUnauthorized })

    await expect(api.send('POST', '/api/v1/auth/change-password', {})).rejects.toMatchObject({ code: 'invalid_credentials' })
    expect(onUnauthorized).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('sends JSON bodies and accepts 204 answers', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    const api = createApiClient({ baseUrl: '', fetch: fetchMock })

    await expect(api.send('POST', '/api/v1/auth/logout', { a: 1 })).resolves.toBeUndefined()
    const init = fetchMock.mock.calls[0]![1]
    expect(init.method).toBe('POST')
    expect(init.body).toBe('{"a":1}')
    expect(init.headers['Content-Type']).toBe('application/json')
  })

  it('builds query strings from defined values only', () => {
    expect(toQuery({ page: 2, search: 'ab c', status: undefined, empty: '' })).toBe('?page=2&search=ab+c')
    expect(toQuery({})).toBe('')
  })

  it('treats a 503 readiness answer as Unhealthy instead of throwing', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('Unhealthy', { status: 503 }))
    const api = createApiClient({ baseUrl: '', fetch: fetchMock })

    await expect(api.getHealth('ready')).resolves.toBe('Unhealthy')
  })
})
