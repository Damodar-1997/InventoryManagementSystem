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

/** The features a host may give a phone-only shop, in display order. */
export const phoneFeatures: readonly CatalogFeature[] = catalog.features.filter((f) => !SERVER_ONLY_FEATURES.has(f.code))

const featureByCode = new Map(catalog.features.map((f) => [f.code, f]))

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

const permissionByCode = new Map(catalog.permissions.map((p) => [p.code, p]))

/**
 * The same rule as the server's EffectivePermissions: (role permissions ∪ the user's grants) − the user's denials,
 * keeping only known permissions whose feature is on. In catalogue order.
 */
export function effectivePermissions(roleGrants: Iterable<string>, overrides: readonly { code: string; isGranted: boolean }[], features: Iterable<string>): string[] {
  const on = new Set(features)
  const result = new Set(roleGrants)
  for (const o of overrides) if (o.isGranted) result.add(o.code)
  for (const o of overrides) if (!o.isGranted) result.delete(o.code)
  return catalog.permissions.filter((p) => result.has(p.code) && (!p.feature || on.has(p.feature))).map((p) => p.code)
}

/** Permissions that only look, export or print again: what a stopped shop keeps (design 10 §4.5). */
const LOOK_ONLY = new Set(['reports.all_users', 'inventory.all_branches', 'sales.invoice.reprint', 'products.export', 'inventory.export', 'reports.export'])

export function viewOnlyPermissions(permissions: readonly string[]): string[] {
  return permissions.filter((code) => code.endsWith('.view') || LOOK_ONLY.has(code))
}

export function permissionFeature(code: string): string | null | undefined {
  return permissionByCode.get(code)?.feature
}
