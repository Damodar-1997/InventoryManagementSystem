import type { ReactNode } from 'react'
import type { RouteObject } from 'react-router'
import { ComingSoonPage } from '@/features/common/ComingSoonPage'
import { AccountPage } from '@/features/account/AccountPage'
import { AuditPage, PlatformAuditPage } from '@/features/audit/AuditPage'
import { LoginPage } from '@/features/auth/LoginPage'
import { RegisterPage } from '@/features/auth/RegisterPage'
import { SetupPage } from '@/features/auth/SetupPage'
import { TenantDetailPage } from '@/features/platform/TenantDetailPage'
import { TenantsPage } from '@/features/platform/TenantsPage'
import { CategoriesPage } from '@/features/products/CategoriesPage'
import { ImportPage } from '@/features/products/ImportPage'
import { LabelsPage } from '@/features/products/LabelsPage'
import { ProductEditorPage } from '@/features/products/ProductEditorPage'
import { ProductsPage } from '@/features/products/ProductsPage'
import { UnitsPage } from '@/features/products/UnitsPage'
import { SettingsPage } from '@/features/settings/SettingsPage'
import { UserDetailPage } from '@/features/users/UserDetailPage'
import { UsersPage } from '@/features/users/UsersPage'
import { AppLayout } from './AppLayout'
import { Home } from './Home'
import { GuestOnly, RequireAccess, RequireSession, SessionBootstrap } from './guards'
import { navigation, type NavItem } from './navigation'

const built = new Set(['/products', '/users', '/settings', '/audit'])

const products = { feature: 'PRODUCTS', permission: 'products.view' }

function gated(item: Pick<NavItem, 'feature' | 'permission'>, element: ReactNode) {
  return (
    <RequireAccess feature={item.feature} permission={item.permission}>
      {element}
    </RequireAccess>
  )
}

export const routes: RouteObject[] = [
  {
    element: <SessionBootstrap />,
    children: [
      {
        element: <GuestOnly />,
        children: [
          { path: '/login', element: <LoginPage /> },
          { path: '/register', element: <RegisterPage /> },
        ],
      },
      { path: '/setup', element: <SetupPage /> },
      {
        element: <RequireSession />,
        children: [
          {
            path: '/',
            element: <AppLayout />,
            children: [
              { index: true, element: <Home /> },
              { path: 'products', element: gated(products, <ProductsPage />) },
              { path: 'products/new', element: gated({ ...products, permission: 'products.manage' }, <ProductEditorPage />) },
              { path: 'products/categories', element: gated(products, <CategoriesPage />) },
              { path: 'products/units', element: gated(products, <UnitsPage />) },
              { path: 'products/import', element: gated({ ...products, permission: 'products.import' }, <ImportPage />) },
              { path: 'products/labels', element: gated({ feature: 'BARCODE', permission: 'labels.print' }, <LabelsPage />) },
              { path: 'products/:productId', element: gated(products, <ProductEditorPage />) },
              { path: 'users', element: gated({ permission: 'users.view' }, <UsersPage />) },
              { path: 'users/:userId', element: gated({ permission: 'users.view' }, <UserDetailPage />) },
              { path: 'settings', element: gated({ permission: 'settings.view' }, <SettingsPage />) },
              { path: 'audit', element: gated({ feature: 'AUDIT_LOGS', permission: 'audit.view' }, <AuditPage />) },
              { path: 'account', element: <AccountPage /> },
              { path: 'platform/tenants', element: gated({ permission: 'platform.tenants.view' }, <TenantsPage />) },
              { path: 'platform/tenants/:tenantId', element: gated({ permission: 'platform.tenants.view' }, <TenantDetailPage />) },
              { path: 'platform/audit', element: gated({ permission: 'platform.audit.view' }, <PlatformAuditPage />) },
              // Modules of later phases: gated like the real thing, with a placeholder that names the phase.
              ...navigation
                .filter((item) => item.path !== '/' && !built.has(item.path))
                .map((item) => ({ path: `${item.path.slice(1)}/*`, element: gated(item, <ComingSoonPage />) })),
              { path: '*', element: <ComingSoonPage /> },
            ],
          },
        ],
      },
    ],
  },
]
