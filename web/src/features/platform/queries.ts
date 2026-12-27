import type { FeatureCatalogItem, PlanView } from '@ims/shared'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

export const plansKey = ['platform', 'plans'] as const
export const featureCatalogKey = ['platform', 'features', 'catalog'] as const

export function usePlans() {
  return useQuery({ queryKey: plansKey, queryFn: () => api.getJson<PlanView[]>('/api/v1/platform/plans') })
}

/** The feature catalogue comes with the app, so it is loaded once. */
export function useFeatureCatalog() {
  return useQuery({ queryKey: featureCatalogKey, queryFn: () => api.getJson<FeatureCatalogItem[]>('/api/v1/platform/features'), staleTime: Infinity })
}
