import type { ReactNode } from 'react'
import type { RouteObject } from 'react-router'
import { ComingSoonPage } from '@/features/common/ComingSoonPage'
import { AccountPage } from '@/features/account/AccountPage'
import { AuditPage, PlatformAuditPage } from '@/features/audit/AuditPage'
import { LoginPage } from '@/features/auth/LoginPage'
import { RegisterPage } from '@/features/auth/RegisterPage'
import { ForgotPasswordPage } from '@/features/auth/ForgotPasswordPage'
import { SetupPage } from '@/features/auth/SetupPage'
import { AdjustmentDetailPage } from '@/features/inventory/AdjustmentDetailPage'
import { AdjustmentsPage } from '@/features/inventory/AdjustmentsPage'
import { CountSheetPage, StartCountPage } from '@/features/inventory/CountPages'
import { ExpiryPage } from '@/features/inventory/ExpiryPage'
import { NewAdjustmentPage } from '@/features/inventory/NewAdjustmentPage'
import { MovementsPage, StockCardPage } from '@/features/inventory/StockCardPage'
import { StockPage } from '@/features/inventory/StockPage'
import { FeatureCatalogPage } from '@/features/platform/FeatureCatalogPage'
import { PlansPage } from '@/features/platform/PlansPage'
import { PlatformDashboardPage } from '@/features/platform/PlatformDashboardPage'
import { SystemPage } from '@/features/platform/SystemPage'
import { TenantDetailPage } from '@/features/platform/TenantDetailPage'
import { BillingPage } from '@/features/sales/BillingPage'
import { CustomerDetailPage, CustomersPage } from '@/features/sales/CustomersPage'
import { InvoiceDetailPage } from '@/features/sales/InvoiceDetailPage'
import { InvoicesPage, PaymentsPage } from '@/features/sales/InvoicesPage'
import { NotificationsPage } from '@/features/notifications/NotificationsPage'
import { ReportPage, ReportsPage } from '@/features/reports/ReportsPage'
import { TenantsPage } from '@/features/platform/TenantsPage'
import { CategoriesPage } from '@/features/products/CategoriesPage'
import { ImportPage } from '@/features/products/ImportPage'
import { LabelsPage } from '@/features/products/LabelsPage'
import { ProductEditorPage } from '@/features/products/ProductEditorPage'
import { ProductsPage } from '@/features/products/ProductsPage'
import { UnitsPage } from '@/features/products/UnitsPage'
import { SettingsPage } from '@/features/settings/SettingsPage'
import { SyncPage } from '@/features/sync/SyncPage'
import { UserDetailPage } from '@/features/users/UserDetailPage'
import { UsersPage } from '@/features/users/UsersPage'
import { RolesPage } from '@/features/users/RolesPage'
import { AppLayout } from './AppLayout'
import { Home } from './Home'
import { GuestOnly, RequireAccess, RequireSession, SessionBootstrap } from './guards'
import { navigation, type NavItem } from './navigation'

const built = new Set(['/products', '/inventory', '/billing', '/sales', '/customers', '/users', '/roles', '/settings', '/audit', '/reports', '/notifications', '/sync'])

const products = { feature: 'PRODUCTS', permission: 'products.view' }
const inventory = { feature: 'INVENTORY', permission: 'inventory.view' }
const sales = { feature: 'SALES', permission: 'sales.view' }
const customers = { feature: 'CUSTOMERS', permission: 'customers.view' }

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
          { path: '/forgot-password', element: <ForgotPasswordPage /> },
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
              { path: 'inventory', element: gated(inventory, <StockPage />) },
              { path: 'inventory/products/:productId', element: gated(inventory, <StockCardPage />) },
              { path: 'inventory/movements', element: gated({ ...inventory, permission: 'inventory.ledger.view' }, <MovementsPage />) },
              { path: 'inventory/adjustments', element: gated(inventory, <AdjustmentsPage />) },
              { path: 'inventory/adjustments/new', element: gated(inventory, <NewAdjustmentPage />) },
              { path: 'inventory/adjustments/:adjustmentId', element: gated(inventory, <AdjustmentDetailPage />) },
              { path: 'inventory/counts', element: gated(inventory, <AdjustmentsPage key="counts" counts />) },
              { path: 'inventory/counts/new', element: gated({ ...inventory, permission: 'inventory.count' }, <StartCountPage />) },
              { path: 'inventory/counts/:countId', element: gated(inventory, <CountSheetPage />) },
              { path: 'inventory/expiry', element: gated({ feature: 'EXPIRY', permission: 'inventory.expiry.view' }, <ExpiryPage />) },
              { path: 'billing', element: gated({ feature: 'SALES', permission: 'sales.invoice.create' }, <BillingPage />) },
              { path: 'sales', element: gated(sales, <InvoicesPage />) },
              { path: 'sales/payments', element: gated(sales, <PaymentsPage />) },
              { path: 'sales/invoices/:invoiceId', element: gated(sales, <InvoiceDetailPage />) },
              { path: 'customers', element: gated(customers, <CustomersPage />) },
              { path: 'customers/new', element: gated({ ...customers, permission: 'customers.manage' }, <CustomerDetailPage key="new" />) },
              { path: 'customers/:customerId', element: gated(customers, <CustomerDetailPage />) },
              { path: 'reports', element: gated({ permission: 'reports.view' }, <ReportsPage />) },
              { path: 'reports/:reportCode', element: gated({ permission: 'reports.view' }, <ReportPage />) },
              { path: 'notifications', element: gated({ feature: 'NOTIFICATIONS', permission: 'notifications.view' }, <NotificationsPage />) },
              { path: 'users', element: gated({ permission: 'users.view' }, <UsersPage />) },
              { path: 'users/:userId', element: gated({ permission: 'users.view' }, <UserDetailPage />) },
              { path: 'roles', element: gated({ permission: 'users.view' }, <RolesPage />) },
              { path: 'settings', element: gated({ permission: 'settings.view' }, <SettingsPage />) },
              { path: 'sync', element: gated({ feature: 'OFFLINE_BILLING', permission: 'sync.conflicts.resolve' }, <SyncPage />) },
              { path: 'audit', element: gated({ feature: 'AUDIT_LOGS', permission: 'audit.view' }, <AuditPage />) },
              { path: 'account', element: <AccountPage /> },
              { path: 'platform', element: gated({ permission: 'platform.tenants.view' }, <PlatformDashboardPage />) },
              { path: 'platform/tenants', element: gated({ permission: 'platform.tenants.view' }, <TenantsPage />) },
              { path: 'platform/plans', element: gated({ permission: 'platform.tenants.view' }, <PlansPage />) },
              { path: 'platform/features', element: gated({ permission: 'platform.tenants.view' }, <FeatureCatalogPage />) },
              { path: 'platform/system', element: gated({ permission: 'platform.tenants.view' }, <SystemPage />) },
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
