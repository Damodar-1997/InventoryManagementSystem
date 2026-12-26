import type { PermissionView, RoleView } from '@ims/shared'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

export function useRoles() {
  return useQuery({ queryKey: ['roles'], queryFn: () => api.getJson<RoleView[]>('/api/v1/roles'), staleTime: 5 * 60_000 })
}

export function usePermissions() {
  return useQuery({ queryKey: ['permissions'], queryFn: () => api.getJson<PermissionView[]>('/api/v1/permissions'), staleTime: 5 * 60_000 })
}
