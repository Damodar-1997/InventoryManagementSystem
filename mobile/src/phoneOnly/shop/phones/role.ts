import { openMessage, type LicenceEntry, type LicenceState } from '@ims/shared/licence'
import * as SecureStore from 'expo-secure-store'
import { getShopMeta, setShopMeta } from '../db'
import { MAIN_PHONE, type RequestPhone } from '../engine/support'
import { LinkError } from './link'
import type { SyncPackage, SyncReport } from './syncData'

/**
 * Where this phone stands in its shop (design 11 §2). A shop phone without a role is the owner's main phone. A sync
 * phone keeps its own copy and its role in the shop database; a live phone keeps no shop data at all (live.ts).
 */
export interface SyncRole {
  kind: 'sync'
  id: string
  name: string
  series: string
  /** The main phone's phone code: the licence entry names that phone (design 11 §7). */
  mainPhoneCode: string
  /** The main phone's last Wi-Fi address, for Sync now. */
  mainAddress: string | null
  /** Our last change-log number the main phone has merged. */
  sentUpto: number
  /** The main phone's last change-log number we have merged. */
  receivedUpto: number
  lastSyncAt: string | null
}

const ROLE_KEY = 'phoneRole'
const PHONE_KEY = 'ims.shop.phoneKey'

export async function syncRole(): Promise<SyncRole | null> {
  return getShopMeta<SyncRole>(ROLE_KEY)
}

export async function saveSyncRole(role: SyncRole): Promise<void> {
  await setShopMeta(ROLE_KEY, role)
}

export async function savePhoneKey(key: string): Promise<void> {
  await SecureStore.setItemAsync(PHONE_KEY, key)
}

export async function phoneKey(): Promise<string | null> {
  return SecureStore.getItemAsync(PHONE_KEY)
}

/** The engine's view of this phone: the main phone, or a sync phone with its own series. */
export function enginePhoneOf(role: SyncRole | null): RequestPhone {
  return role ? { kind: 'sync', id: role.id, series: role.series } : MAIN_PHONE
}

// ---- Messages between the phones (sealed with the phone's key, @ims/shared/licence phoneLink) ----

export type PhoneKind = 'live' | 'sync'

/** What the main phone gives a phone that joins (over the link, or in the pairing file). */
export interface JoinAnswer {
  phoneId: string
  phoneKey: string
  kind: PhoneKind
  name: string
  series: string | null
  shopName: string
  mainPhoneCode: string
  mainAddress: string | null
  /** Sync phones only: they check in by themselves (design 11 §7). */
  activationCode: string | null
  /** Sync phones only: the first full copy of the shop. */
  snapshot: SyncPackage | null
}

/** The licence as the main phone decides it, for a live phone (which has no licence of its own). */
export interface LiveLicence {
  state: LicenceState
  entry: LicenceEntry | null
}

export type PhoneRequest =
  | { type: 'join' }
  | { type: 'sync'; pkg: SyncPackage }
  | { type: 'signIn'; userName: string; password: string }
  | { type: 'session'; token: string }
  | { type: 'api'; token: string; url: string; method: string; body: string | null }
  | { type: 'changePassword'; token: string; current: string; next: string }
  | { type: 'language'; token: string; language: string }
  | { type: 'signOut'; token: string }

export type PhoneAnswer =
  | { ok: true; join?: JoinAnswer; pkg?: SyncPackage; report?: SyncReport; token?: string; status?: number; body?: string; licence?: LiveLicence; user?: unknown; context?: unknown }
  | { ok: false; error: string; code?: string }

/** Reads the main phone's answer: locked with the key, or a plain refusal (a removed phone). */
export function readAnswer(line: string, phone: string, key: string, maxAgeMs?: number | null): PhoneAnswer {
  let plain: { ok?: boolean; error?: string; box?: string; code?: string; phone?: string }
  try {
    plain = JSON.parse(line) as typeof plain
  } catch {
    throw new LinkError('The owner’s phone answered something this app does not understand.')
  }
  if (plain.ok === false && !plain.box) return { ok: false, error: plain.error ?? 'The owner’s phone refused.', code: plain.code }
  if (plain.phone !== phone) throw new LinkError('The owner’s phone answered for another phone.')
  return maxAgeMs === undefined ? openMessage<PhoneAnswer>(line, key) : openMessage<PhoneAnswer>(line, key, Date.now(), maxAgeMs)
}
