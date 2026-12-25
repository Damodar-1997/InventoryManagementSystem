import type { RouteObject } from 'react-router'
import { ComingSoonPage } from '@/features/common/ComingSoonPage'
import { DashboardPage } from '@/features/dashboard/DashboardPage'
import { AppLayout } from './AppLayout'
import { navigation } from './navigation'

export const routes: RouteObject[] = [
  {
    path: '/',
    element: <AppLayout />,
    children: [
      { index: true, element: <DashboardPage /> },
      // Every not-yet-built module gets an explicit placeholder route, so nothing 404s.
      ...navigation
        .filter((item) => item.path !== '/')
        .map((item) => ({ path: `${item.path.slice(1)}/*`, element: <ComingSoonPage /> })),
      { path: '*', element: <ComingSoonPage /> },
    ],
  },
]
