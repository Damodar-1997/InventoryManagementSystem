import { appIsActive } from '../appActive'
import { ApiError, type DeviceRegistration, type MeContext, type SyncPull, type SyncPushResult } from '@ims/shared'
import Constants from 'expo-constants'
import * as Crypto from 'expo-crypto'
import * as Device from 'expo-device'
import * as SecureStore from 'expo-secure-store'
import { AppState, Platform } from 'react-native'
import { useSyncExternalStore } from 'react'
import { api, hasAccessToken } from '../session'
import { getMeta, setMeta } from './db'
import { isNetworkError, isOnline, markServer, onOnlineChange } from './network'
import { counts, forgetOldFinished, noteServerNumber, pendingRows, record, recordFailure, rowsWithStatus, type OutboxCounts } from './outbox'
import { applyPull, cacheInfo, cachedCursor, localProductCount, prepareCacheFor } from './store'

/**
 * Keeps the phone and the server in step (docs/design/05 §4): registers the phone for offline billing, sends the
 * outbox in the order the work was made, asks what a manager decided about held work, and downloads what changed.
 * Runs when the app opens or comes back, when the internet comes back, after each offline bill, every two minutes
 * while the app is open, and in the background when the phone allows. One run at a time; after a failure the next
 * try waits longer (15 s, 30 s, … up to 10 minutes).
 */

export type StoredDevice = DeviceRegistration & { tenantId: string; revoked?: boolean }

export interface SyncState {
  running: boolean
  lastSyncAt: string | null
  lastError: string | null
  counts: OutboxCounts
  /** This phone may bill offline now: registered, not switched off, and products downloaded. */
  offlineReady: boolean
  device: StoredDevice | null
  products: number
}

interface SyncUser {
  tenantId: string
  userId: string
  /** OFFLINE_BILLING and sales.offline.create: register and download. */
  offlineAllowed: boolean
  /** MOBILE_APP and mobile.use: send the outbox. */
  pushAllowed: boolean
}

const emptyCounts: OutboxCounts = { pending: 0, conflict: 0, refused: 0, otherUsers: 0 }
let state: SyncState = { running: false, lastSyncAt: null, lastError: null, counts: emptyCounts, offlineReady: false, device: null, products: 0 }
let user: SyncUser | null = null
let running: Promise<void> | null = null
let failures = 0
let notBefore = 0
const listeners = new Set<() => void>()

function update(change: Partial<SyncState>) {
  state = { ...state, ...change }
  listeners.forEach((l) => l())
}

export function getSyncState(): SyncState {
  return state
}

export function useSyncState(): SyncState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state,
  )
}

export function userFromContext(context: MeContext): SyncUser | null {
  if (!context.tenant) return null
  const has = (feature: string, permission: string) => context.enabledFeatures.includes(feature) && context.permissions.includes(permission)
  return {
    tenantId: context.tenant.id,
    userId: context.user.id,
    offlineAllowed: has('OFFLINE_BILLING', 'sales.offline.create'),
    pushAllowed: has('MOBILE_APP', 'mobile.use'),
  }
}

/** Who is signed in (null: nobody). Loads that business's saved state for the badge. */
export async function setSyncUser(context: MeContext | null): Promise<void> {
  user = context ? userFromContext(context) : null
  if (!user) {
    update({ counts: emptyCounts, offlineReady: false, device: null, products: 0, lastError: null })
    return
  }
  await prepareCacheFor(user.tenantId)
  await refreshLocalState()
}

/** Recounts the outbox and the saved copy (after an offline bill, say). */
export async function refreshLocalState(): Promise<void> {
  if (!user) return
  const device = await getMeta<StoredDevice>(`device:${user.tenantId}`)
  const products = await localProductCount()
  const info = await cacheInfo()
  update({
    counts: await counts(user.tenantId, user.userId),
    device,
    products,
    lastSyncAt: info?.lastPullAt ?? state.lastSyncAt,
    offlineReady: user.offlineAllowed && !!device && !device.revoked && !!info?.lastPullAt,
  })
}

export async function storedDevice(tenantId: string): Promise<StoredDevice | null> {
  return getMeta<StoredDevice>(`device:${tenantId}`)
}

/** This installation's id, kept in secure storage (a new install is a new phone with a new series). */
async function deviceUid(): Promise<string> {
  const key = 'ims.deviceUid'
  let uid = await SecureStore.getItemAsync(key)
  if (!uid) {
    uid = Crypto.randomUUID()
    await SecureStore.setItemAsync(key, uid)
  }
  return uid
}

const appVersion = () => Constants.expoConfig?.version ?? null
const deviceName = () => (Device.modelName ? `${Device.manufacturer ? `${Device.manufacturer} ` : ''}${Device.modelName}`.slice(0, 100) : 'Phone')

async function register(u: SyncUser): Promise<StoredDevice | null> {
  const existing = await storedDevice(u.tenantId)
  if (existing?.revoked) return existing
  try {
    const registration = await api.send<DeviceRegistration>('POST', '/api/v1/sync/devices', {
      deviceUid: await deviceUid(),
      name: deviceName(),
      platform: Platform.OS === 'ios' ? 'ios' : 'android',
      appVersion: appVersion(),
    })
    const device: StoredDevice = { ...registration, tenantId: u.tenantId }
    await setMeta(`device:${u.tenantId}`, device)
    await noteServerNumber(device)
    await setMeta('settings', registration.settings)
    return device
  } catch (error) {
    if (error instanceof ApiError && error.code === 'device_revoked') return markRevoked(u.tenantId, existing)
    throw error
  }
}

async function markRevoked(tenantId: string, existing: StoredDevice | null): Promise<StoredDevice | null> {
  if (!existing) return null
  const device = { ...existing, revoked: true }
  await setMeta(`device:${tenantId}`, device)
  return device
}

async function push(u: SyncUser, device: StoredDevice): Promise<void> {
  for (;;) {
    const rows = await pendingRows(u.tenantId, u.userId, 50)
    if (rows.length === 0) return
    let result: SyncPushResult
    try {
      result = await api.send<SyncPushResult>('POST', '/api/v1/sync/push', {
        deviceId: device.deviceId,
        appVersion: appVersion(),
        deviceName: deviceName(),
        operations: rows.map((r) => ({ clientTransactionId: r.id, deviceSequence: r.seq, operation: r.operation, deviceCreatedAt: r.createdAt, payload: r.payload })),
      })
    } catch (error) {
      await recordFailure(rows.map((r) => r.id), error instanceof Error ? error.message : 'Not sent')
      throw error
    }
    for (const r of result.results) await record(r)
    await refreshLocalState()
    if (rows.length < 50) return
  }
}

/** Held work: what a manager decided since. */
async function checkHeld(u: SyncUser, device: StoredDevice): Promise<void> {
  const held = await rowsWithStatus(u.tenantId, u.userId, ['conflict'])
  for (let i = 0; i < held.length; i += 200) {
    const ids = held.slice(i, i + 200).map((r) => r.id)
    const result = await api.send<SyncPushResult>('POST', '/api/v1/sync/status', { deviceId: device.deviceId, clientTransactionIds: ids })
    for (const r of result.results) if (r.status !== 'conflict') await record(r)
  }
}

async function pull(u: SyncUser, device: StoredDevice): Promise<void> {
  let cursor = await cachedCursor()
  for (let page = 0; page < 200; page++) {
    const query = new URLSearchParams({ deviceId: device.deviceId, limit: '500' })
    if (cursor) query.set('cursor', cursor)
    let result: SyncPull
    try {
      result = await api.getJson<SyncPull>(`/api/v1/sync/pull?${query}`)
    } catch (error) {
      if (error instanceof ApiError && error.code === 'device_revoked') {
        await markRevoked(u.tenantId, device)
        return
      }
      throw error
    }
    await applyPull(result, u.tenantId)
    cursor = result.cursor
    if (!result.hasMore) return
  }
}

/** One full run: register, send, check held work, download. Waits for a run already going. */
export function syncNow(options: { force?: boolean } = {}): Promise<void> {
  if (running) return running
  const u = user
  if (!u || !hasAccessToken()) return Promise.resolve()
  if (!options.force && Date.now() < notBefore) return Promise.resolve()
  running = (async () => {
    update({ running: true })
    try {
      let device = await storedDevice(u.tenantId)
      if (u.offlineAllowed && !device?.revoked) device = await register(u)
      if (device && u.pushAllowed && !device.revoked) {
        await push(u, device)
        await checkHeld(u, device)
        await forgetOldFinished()
      }
      if (device && u.offlineAllowed && !device.revoked) await pull(u, device)
      failures = 0
      notBefore = 0
      markServer(true)
      update({ lastError: null, lastSyncAt: new Date().toISOString() })
    } catch (error) {
      failures += 1
      notBefore = Date.now() + Math.min(600_000, 15_000 * 2 ** (failures - 1))
      update({ lastError: isNetworkError(error) ? 'No internet. Will try again.' : error instanceof Error ? error.message : 'Sync failed.' })
    } finally {
      await refreshLocalState()
      update({ running: false })
      running = null
    }
  })()
  return running
}

let started = false

/** Starts the automatic runs while the app is open (once). */
export function startAutoSync(): void {
  if (started) return
  started = true
  // Only while the app is on the screen: in the background the phone sleeps (the background task sends waiting work).
  setInterval(() => appIsActive() && void syncNow(), 120_000)
  AppState.addEventListener('change', (s) => s === 'active' && void syncNow())
  onOnlineChange(() => isOnline() && void syncNow({ force: true }))
}
