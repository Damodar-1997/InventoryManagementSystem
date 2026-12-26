import { useQuery } from '@tanstack/react-query'
import type { MeContext } from '@ims/shared'
import { api } from './api'
import { useAuth } from './auth'
import { meContextKey } from './queryClient'

/** GET /me/context for the signed-in user; drives menus and route guards (the server checks again). */
export function useMeContext() {
  const { status } = useAuth()
  return useQuery({
    queryKey: meContextKey,
    queryFn: () => api.getJson<MeContext>('/api/v1/me/context'),
    enabled: status === 'signedIn',
    staleTime: 60_000,
  })
}

export interface Requirement {
  feature?: string
  permission?: string
}

/** True when the business has the feature and the user holds the permission (each only if given). */
export function allows(context: MeContext | undefined, { feature, permission }: Requirement): boolean {
  if (!context) return false
  if (feature && !context.enabledFeatures.includes(feature)) return false
  if (permission && !context.permissions.includes(permission)) return false
  return true
}

export function useCan() {
  const { data } = useMeContext()
  return {
    context: data,
    can: (requirement: Requirement) => allows(data, requirement),
    has: (permission: string) => allows(data, { permission }),
  }
}
