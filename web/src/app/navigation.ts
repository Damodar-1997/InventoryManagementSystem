import {
  Bell,
  Boxes,
  Building2,
  Building,
  ClipboardList,
  FileText,
  History,
  LayoutDashboard,
  Layers,
  Server,
  ToggleRight,
  type LucideIcon,
  Package,
  ReceiptIndianRupee,
  ScrollText,
  Settings,
  Smartphone,
  ShoppingCart,
  Truck,
  Users,
  UserCog,
  ShieldCheck,
  Wallet,
  BarChart3,
} from 'lucide-react'

/**
 * Sidebar navigation (docs/design/06-ui-navigation.md §2).
 * From Phase 1 an item is shown only when the tenant has `feature` enabled AND the user holds
 * `permission` (both come from GET /api/v1/me/context). The server enforces both regardless.
 */
export interface NavItem {
  label: string
  path: string
  icon: LucideIcon
  /** Feature code that gates the module; undefined = always available. */
  feature?: string
  /** Permission needed to see the menu entry. */
  permission?: string
  /** Roadmap phase in which the screen is built (docs/design/07-roadmap.md). */
  phase: number
}

export const navigation: readonly NavItem[] = [
  { label: 'Dashboard', path: '/', icon: LayoutDashboard, permission: 'dashboard.view', phase: 7 },
  { label: 'Products', path: '/products', icon: Package, feature: 'PRODUCTS', permission: 'products.view', phase: 2 },
  { label: 'Inventory', path: '/inventory', icon: Boxes, feature: 'INVENTORY', permission: 'inventory.view', phase: 3 },
  { label: 'Purchases', path: '/purchases', icon: Truck, feature: 'PURCHASES', permission: 'purchases.view', phase: 4 },
  { label: 'Sales & Billing', path: '/billing', icon: ShoppingCart, feature: 'SALES', permission: 'sales.invoice.create', phase: 5 },
  { label: 'Invoices & Payments', path: '/sales', icon: FileText, feature: 'SALES', permission: 'sales.view', phase: 5 },
  { label: 'Customers', path: '/customers', icon: Users, feature: 'CUSTOMERS', permission: 'customers.view', phase: 5 },
  { label: 'Suppliers', path: '/suppliers', icon: ClipboardList, feature: 'SUPPLIERS', permission: 'suppliers.view', phase: 4 },
  { label: 'Finance', path: '/finance', icon: Wallet, feature: 'FINANCE', permission: 'finance.view', phase: 6 },
  { label: 'Reports', path: '/reports', icon: BarChart3, permission: 'reports.view', phase: 7 },
  { label: 'Notifications', path: '/notifications', icon: Bell, feature: 'NOTIFICATIONS', permission: 'notifications.view', phase: 7 },
  { label: 'Offline sync', path: '/sync', icon: Smartphone, feature: 'OFFLINE_BILLING', permission: 'sync.conflicts.resolve', phase: 9 },
  { label: 'Branches & Warehouses', path: '/org', icon: Building2, permission: 'org.view', phase: 8 },
  { label: 'User Management', path: '/users', icon: UserCog, permission: 'users.view', phase: 1 },
  { label: 'Roles', path: '/roles', icon: ShieldCheck, permission: 'users.view', phase: 1 },
  { label: 'Audit Logs', path: '/audit', icon: ScrollText, feature: 'AUDIT_LOGS', permission: 'audit.view', phase: 1 },
  { label: 'Business Settings', path: '/settings', icon: Settings, permission: 'settings.view', phase: 1 },
]

/** Platform (Super Admin) menu. Platform users belong to no business, so the tenant menu above is empty for them. */
export const platformNavigation: readonly NavItem[] = [
  { label: 'Dashboard', path: '/platform', icon: LayoutDashboard, permission: 'platform.tenants.view', phase: 1 },
  { label: 'Businesses', path: '/platform/tenants', icon: Building, permission: 'platform.tenants.view', phase: 1 },
  { label: 'Plans', path: '/platform/plans', icon: Layers, permission: 'platform.tenants.view', phase: 1 },
  { label: 'Features', path: '/platform/features', icon: ToggleRight, permission: 'platform.tenants.view', phase: 1 },
  { label: 'System', path: '/platform/system', icon: Server, permission: 'platform.tenants.view', phase: 1 },
  { label: 'Platform audit', path: '/platform/audit', icon: History, permission: 'platform.audit.view', phase: 1 },
]

export const brandIcon = ReceiptIndianRupee

export function findNavItem(pathname: string): NavItem | undefined {
  return navigation.find((item) => item.path !== '/' && (pathname === item.path || pathname.startsWith(`${item.path}/`)))
}
