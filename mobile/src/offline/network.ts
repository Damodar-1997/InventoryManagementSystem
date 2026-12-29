import { ApiError } from '@ims/shared'
import * as Network from 'expo-network'
import { useSyncExternalStore } from 'react'
import { isLocalMode } from '../localApi'

/**
 * Whether the server can be reached: the phone has a network, and the last request did not fail for lack of one.
 * A request that fails to connect marks the server unreachable at once, so the next bill goes to the outbox without
 * waiting; any answer from the server marks it reachable again.
 */
let networkUp = true
let serverUp = true
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((l) => l())
}

export function isOnline(): boolean {
  // A phone-only shop needs no server: its own engine always answers.
  return isLocalMode() || (networkUp && serverUp)
}

export function markServer(reachable: boolean): void {
  if (serverUp === reachable) return
  serverUp = reachable
  emit()
}

export function onOnlineChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useOnline(): boolean {
  return useSyncExternalStore(onOnlineChange, isOnline)
}

/** Follows the phone's network; called once when the app starts. */
export function watchNetwork(): () => void {
  const apply = (state: Network.NetworkState) => {
    const up = state.isConnected !== false && state.isInternetReachable !== false
    if (up !== networkUp) {
      networkUp = up
      // A new network: try the server again.
      if (up) serverUp = true
      emit()
    }
  }
  void Network.getNetworkStateAsync().then(apply, () => undefined)
  const subscription = Network.addNetworkStateListener(apply)
  return () => subscription.remove()
}

/** A failure to reach the server (no network, server down, too slow), as opposed to an answer from it. */
export function isNetworkError(error: unknown): boolean {
  if (error instanceof ApiError) return error.status === 502 || error.status === 503 || error.status === 504
  if (error instanceof TypeError) return true
  if (!(error instanceof Error)) return false
  if (error.name === 'AbortError' || error.name === 'TimeoutError') return true
  // Android's fetch reports a server it cannot reach as a plain Error, e.g.
  // "fetch failed: java.net.ConnectException: Failed to connect to /192.168.0.3:5080".
  return /fetch failed|network request failed|failed to connect|connectexception|unknownhost|sockettimeout|timed? ?out|unable to resolve host/i.test(error.message)
}

/** fetch with a time limit: a phone on a weak signal must not wait for ever before billing offline. */
export function fetchWithTimeout(ms: number): typeof fetch {
  return async (input, init) => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), ms)
    init?.signal?.addEventListener('abort', () => controller.abort())
    try {
      const response = await globalThis.fetch(input, { ...init, signal: controller.signal })
      markServer(true)
      return response
    } catch (error) {
      if (isNetworkError(error)) markServer(false)
      throw error
    } finally {
      clearTimeout(timer)
    }
  }
}
