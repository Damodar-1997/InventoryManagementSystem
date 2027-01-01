import { useQuery } from '@tanstack/react-query'
import { api } from '../../session'
import type { WaitingProduct } from './engine/catalog'
import { useShopSession } from './sessionContext'

/** On the owner's phone: how many products added on staff phones wait for approval (0 elsewhere). */
export function useWaitingCount(): number {
  const session = useShopSession()
  const approves = session.place === 'main' && session.can({ feature: 'PRODUCTS', permission: 'products.manage' })
  const waiting = useQuery({
    queryKey: ['shop', 'products', 'waiting'],
    queryFn: () => api.getJson<WaitingProduct[]>('/api/v1/shop/products/waiting'),
    enabled: approves,
    staleTime: 60_000,
  })
  return approves ? (waiting.data?.length ?? 0) : 0
}
