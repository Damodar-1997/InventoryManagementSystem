import catalogJson from '../catalog.json'

/**
 * The server's catalogue of features, permissions, built-in roles and plans, for the phone-only app (ADR 0020).
 * catalog.json is written by the server's tests (CatalogJsonTests), so both always agree.
 */
export interface CatalogFeature {
  code: string
  name: string
  module: string
  description: string
  isCore: boolean
  sortOrder: number
  /** AND of OR groups: every group needs one of its features. */
  requiresAll: string[][]
}

export interface CatalogPermission {
  code: string
  /** The feature that must be on, or null for administration permissions. */
  feature: string | null
  description: string
}

export interface CatalogRole {
  code: string
  name: string
  description: string
  permissions: string[]
}

export interface CatalogPlan {
  code: string
  name: string
  description: string
  isDefault: boolean
  features: string[]
}

export interface Catalog {
  features: CatalogFeature[]
  permissions: CatalogPermission[]
  roles: CatalogRole[]
  plans: CatalogPlan[]
}

export const catalog = catalogJson as Catalog

/**
 * Features that need a server: several phones, branches or warehouses, and the server's own sign-in extras. A phone-
 * only shop is one phone with one branch and one warehouse, so these are never on there.
 */
export const SERVER_ONLY_FEATURES: ReadonlySet<string> = new Set(['MULTI_BRANCH', 'MULTI_WAREHOUSE', 'STOCK_TRANSFER', 'MOBILE_APP', 'OFFLINE_BILLING', 'TWO_FACTOR'])

/**
 * Features only a phone-only shop has (design 11): more phones in the shop, working live on the owner's phone or
 * synced later. The server has no such features, so they are not in catalog.json.
 */
export const PHONE_FEATURES: readonly CatalogFeature[] = [
  {
    code: 'PHONE_LIVE',
    name: 'More phones: live over Wi-Fi',
    module: 'Mobile',
    description: 'Staff phones work live on the owner’s phone over the shop Wi-Fi or the owner’s hotspot.',
    isCore: false,
    sortOrder: 1000,
    requiresAll: [['SALES']],
  },
  {
    code: 'PHONE_SYNC',
    name: 'More phones: work alone, sync later',
    module: 'Mobile',
    description: 'Staff phones keep their own copy, work without any connection, and sync with the owner’s phone later.',
    isCore: false,
    sortOrder: 1001,
    requiresAll: [['SALES']],
  },
]

/** The features a host may give a phone-only shop, in display order. */
export const phoneFeatures: readonly CatalogFeature[] = [...catalog.features.filter((f) => !SERVER_ONLY_FEATURES.has(f.code)), ...PHONE_FEATURES]

const featureByCode = new Map([...catalog.features, ...PHONE_FEATURES].map((f) => [f.code, f]))

/**
 * A whole, valid feature list for a phone-only shop: only phone features, the core ones always in, and every feature
 * whose dependencies are missing taken out (the same rule as the server's FeatureGraph). In catalogue order.
 */
export function normalizeFeatures(codes: Iterable<string>): string[] {
  const on = new Set([...codes].filter((c) => featureByCode.has(c) && !SERVER_ONLY_FEATURES.has(c)))
  for (const f of phoneFeatures) if (f.isCore) on.add(f.code)
  let changed = true
  while (changed) {
    changed = false
    for (const code of [...on]) {
      const f = featureByCode.get(code)!
      if (!f.isCore && f.requiresAll.some((group) => !group.some((g) => on.has(g)))) {
        on.delete(code)
        changed = true
      }
    }
  }
  return phoneFeatures.filter((f) => on.has(f.code)).map((f) => f.code)
}

/** A shop's features: its plan's, plus the host's extra switches on, minus the ones switched off. */
export function shopFeatures(planFeatures: readonly string[], switchedOn: readonly string[], switchedOff: readonly string[]): string[] {
  const off = new Set(switchedOff)
  return normalizeFeatures([...planFeatures, ...switchedOn].filter((c) => !off.has(c)))
}

/**
 * Permissions only a phone-only shop has: the shop package (design 10 §4.7a). Administration permissions (no feature).
 * The server has no such permissions, so they are not in catalog.json.
 */
export const PHONE_PERMISSIONS: readonly CatalogPermission[] = [
  { code: 'shop.package.export', feature: null, description: 'Export the whole shop (users, products, stock, customers, bills) as a package file.' },
  { code: 'shop.package.import', feature: null, description: 'Import a package file. This replaces everything on the phone.' },
]

/** Every permission a phone-only shop knows, in display order. */
export const phonePermissions: readonly CatalogPermission[] = [...catalog.permissions, ...PHONE_PERMISSIONS]

/** The phone-only permissions each built-in role has besides the server's (the Owner has them all). */
const PHONE_ROLE_PERMISSIONS: Readonly<Record<string, readonly string[]>> = { TENANT_ADMIN: PHONE_PERMISSIONS.map((p) => p.code) }

/** A built-in role's permissions on a phone-only shop: the server's, plus the phone-only ones. */
export function phoneRolePermissions(role: CatalogRole): string[] {
  return [...role.permissions, ...(PHONE_ROLE_PERMISSIONS[role.code] ?? [])]
}

const permissionByCode = new Map(phonePermissions.map((p) => [p.code, p]))

/**
 * The same rule as the server's EffectivePermissions: (role permissions ∪ the user's grants) − the user's denials,
 * keeping only known permissions whose feature is on. In catalogue order.
 */
export function effectivePermissions(roleGrants: Iterable<string>, overrides: readonly { code: string; isGranted: boolean }[], features: Iterable<string>): string[] {
  const on = new Set(features)
  const result = new Set(roleGrants)
  for (const o of overrides) if (o.isGranted) result.add(o.code)
  for (const o of overrides) if (!o.isGranted) result.delete(o.code)
  return phonePermissions.filter((p) => result.has(p.code) && (!p.feature || on.has(p.feature))).map((p) => p.code)
}

/** Permissions that only look, export or print again: what a stopped shop keeps (design 10 §4.5). */
const LOOK_ONLY = new Set(['reports.all_users', 'inventory.all_branches', 'sales.invoice.reprint', 'products.export', 'inventory.export', 'reports.export', 'shop.package.export'])

export function viewOnlyPermissions(permissions: readonly string[]): string[] {
  return permissions.filter((code) => code.endsWith('.view') || LOOK_ONLY.has(code))
}

export function permissionFeature(code: string): string | null | undefined {
  return permissionByCode.get(code)?.feature
}
