import type { DeviceListItem, OfflineSettings, PagedResult, SyncConflictListItem, SyncConflictType, SyncConflictView, SyncOperationType } from '@ims/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'

export const syncKeys = {
  all: ['sync'] as const,
  conflicts: (params: object) => ['sync', 'conflicts', params] as const,
  conflict: (id: string) => ['sync', 'conflict', id] as const,
  devices: (params: object) => ['sync', 'devices', params] as const,
  settings: ['sync', 'settings'] as const,
}

export type ConflictFilter = 'open' | 'resolved' | 'rejected' | 'all'
export type DeviceFilter = 'active' | 'revoked' | 'all'

function search(params: Record<string, string | number | undefined>) {
  const s = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') s.set(k, String(v))
  return s.toString()
}

export function useConflicts(params: { status: ConflictFilter; page: number; pageSize: number }) {
  return useQuery({
    queryKey: syncKeys.conflicts(params),
    queryFn: () => api.getJson<PagedResult<SyncConflictListItem>>(`/api/v1/sync/conflicts?${search(params)}`),
  })
}

export function useConflict(id: string | null) {
  return useQuery({
    queryKey: syncKeys.conflict(id ?? ''),
    queryFn: () => api.getJson<SyncConflictView>(`/api/v1/sync/conflicts/${id}`),
    enabled: id !== null,
  })
}

/** Accept (post it anyway) or refuse a held operation; the lists and the bell refresh. */
export function useResolve() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, accept, notes }: { id: string; accept: boolean; notes: string }) =>
      api.send<SyncConflictView>('POST', `/api/v1/sync/conflicts/${id}/${accept ? 'accept' : 'reject'}`, { notes: notes.trim() || null }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: syncKeys.all })
      void queryClient.invalidateQueries({ queryKey: ['notifications'] })
    },
  })
}

export function useDevices(params: { status: DeviceFilter; page: number; pageSize: number }, enabled: boolean) {
  return useQuery({
    queryKey: syncKeys.devices(params),
    queryFn: () => api.getJson<PagedResult<DeviceListItem>>(`/api/v1/devices?${search(params)}`),
    enabled,
  })
}

export function useRevokeDevice() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.send<DeviceListItem>('POST', `/api/v1/devices/${id}/revoke`),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: syncKeys.all }),
  })
}

export function useOfflineSettings() {
  return useQuery({ queryKey: syncKeys.settings, queryFn: () => api.getJson<OfflineSettings>('/api/v1/sync/settings') })
}

export function useSaveOfflineSettings() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: OfflineSettings) => api.send<OfflineSettings>('PUT', '/api/v1/sync/settings', body),
    onSuccess: (saved) => queryClient.setQueryData(syncKeys.settings, saved),
  })
}

export const operationLabels: Record<SyncOperationType, string> = {
  'sales_invoice.create': 'Bill',
  'sales_payment.create': 'Payment',
  'customer.create': 'New customer',
}

/** What each problem means, and what accepting does. */
export const conflictLabels: Record<SyncConflictType, { label: string; accept: string }> = {
  insufficient_stock: { label: 'Not enough stock', accept: 'Post it: the stock goes below zero. Count the stock later.' },
  credit_limit: { label: 'Credit limit', accept: 'Post it: the customer owes more than the limit.' },
  price_or_discount: { label: 'Price or discount', accept: 'Post it with the price and discount given on the phone.' },
  number_taken: { label: 'Bill number used', accept: 'Post it with the next online bill number. The phone number is kept in the notes.' },
  feature_off: { label: 'Offline billing off', accept: 'Post it anyway.' },
  no_permission: { label: 'Permission removed', accept: 'Post it anyway.' },
  device_revoked: { label: 'Phone switched off', accept: 'Post it anyway: it was made before the phone was switched off.' },
  blocked: { label: 'Waiting for a new customer', accept: 'Decide on the new customer first.' },
  invalid: { label: 'Not valid', accept: '' },
  reused_id: { label: 'Repeated id', accept: '' },
}
