import { sealMessage } from '@ims/shared/licence'
import { Directory, File, Paths } from 'expo-file-system'
import * as SecureStore from 'expo-secure-store'
import type { LocalHandler } from '../../../localApi'
import { randomBytes } from '../../platform'
import { pictureUriOf } from '../engine/catalog'
import { ShopError } from '../identity'
import { LinkError, sendLine } from './link'
import { readAnswer, type PhoneAnswer, type PhoneRequest } from './role'

/**
 * A live staff phone (design 11 §4): it keeps no shop data. Sign-in and every screen's request go to the owner's main
 * phone over the shop's Wi-Fi, locked with this phone's key; the session token lives only in memory.
 */

export interface LiveConfig {
  phoneId: string
  phoneKey: string
  name: string
  shopName: string
  /** The main phone's Wi-Fi address: "192.168.1.20:47615". */
  address: string
}

const CONFIG_KEY = 'ims.live'

/** The saved set-up, kept here too so a new address (Scan again) is used by the next request at once. */
let current: LiveConfig | null = null

export async function liveConfig(): Promise<LiveConfig | null> {
  const saved = await SecureStore.getItemAsync(CONFIG_KEY)
  current = saved ? (JSON.parse(saved) as LiveConfig) : null
  return current
}

export async function saveLiveConfig(config: LiveConfig): Promise<void> {
  await SecureStore.setItemAsync(CONFIG_KEY, JSON.stringify(config))
  current = config
}

export async function forgetLiveConfig(): Promise<void> {
  await SecureStore.deleteItemAsync(CONFIG_KEY)
}

/** One request to the main phone, and its answer. */
export async function askMain(saved: LiveConfig, request: PhoneRequest): Promise<Extract<PhoneAnswer, { ok: true }>> {
  const config = current?.phoneId === saved.phoneId ? current : saved
  const line = await sendLine(config.address, sealMessage(request, config.phoneId, config.phoneKey, randomBytes))
  const answer = readAnswer(line, config.phoneId, config.phoneKey)
  if (!answer.ok) {
    const error = new ShopError(answer.error)
    if (answer.code) Object.assign(error, { code: answer.code })
    throw error
  }
  return answer
}

const problem = (status: number, message: string, code: string) =>
  new Response(JSON.stringify({ title: message, detail: message, status, code }), { status, headers: { 'Content-Type': 'application/json' } })

/** A picture chosen on this phone travels as text (the main phone writes it to its own files). */
async function bodyText(body: RequestInit['body']): Promise<string | null> {
  if (body === undefined || body === null) return null
  if (typeof body === 'string') return body
  const uri = pictureUriOf(body)
  if (uri) return JSON.stringify({ base64: await new File(uri).base64() })
  return null
}

/**
 * The live phone's handler for localApi.ts: the server-mode screens' requests, answered by the main phone.
 * `onSignedOut` runs when the main phone no longer knows the session (it restarted, or the user was switched off).
 */
export function liveHandler(config: LiveConfig, token: string, onSignedOut: () => void): LocalHandler {
  return async (url, init) => {
    try {
      const answer = await askMain(config, { type: 'api', token, url, method: (init?.method ?? 'GET').toUpperCase(), body: await bodyText(init?.body) })
      const status = answer.status ?? 200
      return new Response(status === 204 || !answer.body ? null : answer.body, { status, headers: { 'Content-Type': 'application/json' } })
    } catch (error) {
      if (error instanceof LinkError) return problem(503, error.message, 'main_phone_unreachable')
      const message = error instanceof Error ? error.message : String(error)
      if (message === 'Sign in again.') {
        onSignedOut()
        return problem(401, message, 'unauthenticated')
      }
      return problem(422, message, 'business_rule')
    }
  }
}

// ---- Pictures, fetched from the main phone and kept here ----

function pictureFolder(): Directory {
  const folder = new Directory(Paths.cache, 'live-pictures')
  if (!folder.exists) folder.create({ intermediates: true, idempotent: true })
  return folder
}

const fetching = new Map<string, Promise<string | null>>()

/** The file a live phone shows a product's picture from: fetched once from the main phone, then kept. */
export function livePictureUri(handler: LocalHandler, productId: string, imageId: string): Promise<string | null> {
  const file = new File(pictureFolder(), `${imageId}.jpg`)
  if (file.exists) return Promise.resolve(file.uri)
  let running = fetching.get(imageId)
  if (!running) {
    running = (async () => {
      try {
        const response = await handler(`/api/v1/shop/products/${productId}/picture`, { method: 'GET' })
        if (!response.ok) return null
        const { base64 } = (await response.json()) as { base64: string | null }
        if (!base64) return null
        await file.write(base64, { encoding: 'base64' })
        return file.uri
      } catch {
        return null
      } finally {
        fetching.delete(imageId)
      }
    })()
    fetching.set(imageId, running)
  }
  return running
}
