import type { DashboardView } from '@ims/shared'
import type { BottomTabNavigationOptions } from '@react-navigation/bottom-tabs'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from './authContext'
import { Icon, type IconName } from './icons'
import { api } from './session'
import { colors, live, textSize } from './theme'

/** Shared by every tab bar (server mode, phone-only shop, app owner). The round Bill button is in tabBar.tsx. */
export const tabBarBase: BottomTabNavigationOptions = live(() => ({
  tabBarActiveTintColor: colors.primary,
  tabBarInactiveTintColor: colors.muted,
  tabBarLabelStyle: { fontSize: textSize(12), fontWeight: '600' },
  tabBarBadgeStyle: { backgroundColor: colors.danger, color: colors.white, fontSize: textSize(11), fontWeight: '700' },
  headerTitleStyle: { fontWeight: '700' },
}))

/** A tab's icon: a little bolder when it is the open tab. */
export const tabIcon =
  (name: IconName) =>
  ({ color, focused }: { color: string; focused: boolean }) => <Icon name={name} color={color} size={24} strokeWidth={focused ? 2.4 : 1.9} />

/**
 * How many products are low or out of stock, for the badge on the Stock tab. It reads the dashboard answer the Home
 * screen already asks for (same key, so no second request while Home is fresh); none without the dashboard permission.
 */
export function useStockBadge(): number | undefined {
  const { can } = useAuth()
  const allowed = can({ permission: 'dashboard.view' })
  const dashboard = useQuery({
    queryKey: ['dashboard', 'all'],
    queryFn: () => api.getJson<DashboardView>('/api/v1/dashboard?who=all'),
    enabled: allowed,
    staleTime: 5 * 60_000,
  })
  const count = (dashboard.data?.lowStock ?? 0) + (dashboard.data?.outOfStock ?? 0)
  return allowed && count > 0 ? count : undefined
}
