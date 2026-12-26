/**
 * Phase 1 API contracts (backend/src/Inventory.Application/*Contracts.cs), written by hand to match the JSON the API
 * sends (camelCase, enums as camelCase strings). The OpenAPI document at /openapi/v1.json is the reference.
 */

export type ClientType = 'web' | 'mobile'

export interface AuthenticatedUser {
  id: string
  fullName: string
  userName: string
  tenantId: string | null
  isPlatformAdmin: boolean
}

/** POST /api/v1/auth/login, /refresh, /change-password, /two-factor/enable */
export interface TokenResponse {
  accessToken: string
  accessTokenExpiresAt: string
  /** Null for web: the refresh token is in an HttpOnly cookie. */
  refreshToken: string | null
  refreshTokenExpiresAt: string | null
  /** A limited token can only complete this step. */
  requires: 'password_change' | 'two_factor_setup' | null
  user: AuthenticatedUser
}

export interface TwoFactorSetup {
  sharedKey: string
  authenticatorUri: string
}

export interface SessionInfo {
  sessionId: string
  clientType: ClientType
  ipAddress: string | null
  userAgent: string | null
  startedAt: string
  lastUsedAt: string | null
  expiresAt: string
  isCurrent: boolean
}

/** GET /api/v1/me/context */
export interface MeContext {
  user: { id: string; fullName: string; userName: string; email: string | null; isPlatformAdmin: boolean; twoFactorEnabled: boolean }
  tenant: {
    id: string
    code: string
    displayName: string
    legalName: string
    gstScheme: string
    stateCode: string | null
    currencyCode: string
    timeZone: string
  } | null
  branches: { id: string; code: string; name: string; isDefault: boolean }[]
  defaultBranchId: string | null
  enabledFeatures: string[]
  permissions: string[]
  contextVersion: number
}

// ---- Users and roles -------------------------------------------------------------------------------------------

export interface UserSummary {
  id: string
  fullName: string
  userName: string
  email: string | null
  isActive: boolean
  mustChangePassword: boolean
  isLockedOut: boolean
  roles: string[]
  lastLoginAt: string | null
}

export interface PermissionOverride {
  code: string
  isGranted: boolean
}

export interface UserDetail extends UserSummary {
  phone: string | null
  defaultBranchId: string | null
  overrides: PermissionOverride[]
  branchIds: string[]
  effectivePermissions: string[]
  createdAt: string
}

export interface CreateUserRequest {
  fullName: string
  userName: string
  email?: string | null
  phone?: string | null
  temporaryPassword: string
  roles: string[]
  branchIds?: string[]
}

export interface RoleView {
  code: string
  name: string
  description: string | null
  isSystem: boolean
  permissions: string[]
}

export interface PermissionView {
  code: string
  featureCode: string | null
  description: string | null
  featureEnabled: boolean
}

export interface LoginHistoryItem {
  occurredAt: string
  succeeded: boolean
  failureReason: string | null
  clientType: string | null
  ipAddress: string | null
  userAgent: string | null
}

// ---- Business settings and tenants -----------------------------------------------------------------------------

export interface BusinessProfile {
  legalName: string
  displayName: string
  addressLine1: string | null
  addressLine2: string | null
  city: string | null
  postalCode: string | null
  phone: string | null
  email: string | null
  timeZone: string
  currencyCode: string
  fiscalYearStartMonth: number
  gstScheme: 'unregistered' | 'regular' | 'composition'
  gstin: string | null
  pan: string | null
  stateCode: string | null
}

export type TenantStatus = 'pending' | 'active' | 'suspended' | 'deactivated'

export interface TenantSummary {
  id: string
  code: string
  displayName: string
  legalName: string
  status: TenantStatus
  planCode: string | null
  userCount: number
  createdAt: string
  lastLoginAt: string | null
}

export interface TenantDetail {
  id: string
  code: string
  status: TenantStatus
  statusReason: string | null
  planCode: string | null
  contextVersion: number
  createdAt: string
  profile: BusinessProfile
}

export interface TenantAdminInput {
  fullName: string
  userName: string
  email?: string | null
  phone?: string | null
  password: string
}

// ---- Feature management ----------------------------------------------------------------------------------------

export interface TenantFeature {
  code: string
  name: string
  module: string
  description: string | null
  isCore: boolean
  isSwitchedOn: boolean
  isEffective: boolean
  /** AND of OR groups: every group needs one of its features. */
  requiresAll: string[][]
  unmetGroups: string[][]
  enabledDependents: string[]
  modifiedAt: string | null
}

export interface TenantFeatures {
  tenantId: string
  contextVersion: number
  features: TenantFeature[]
}

export interface FeatureChangeRequest {
  enable: boolean
  autoEnableDependencies?: boolean
  cascadeDisable?: boolean
  remarks?: string | null
}

export interface FeatureChangeResult {
  changes: { code: string; enabled: boolean; source: string }[]
  contextVersion: number
}

export interface FeatureHistoryItem {
  id: string
  featureCode: string
  featureName: string
  previousStatus: boolean | null
  newStatus: boolean
  source: string
  modifiedBy: string | null
  modifiedByName: string | null
  modifiedAt: string
  remarks: string | null
}

export interface PlanView {
  id: string
  code: string
  name: string
  description: string | null
  isDefault: boolean
  features: string[]
}

// ---- Audit -----------------------------------------------------------------------------------------------------

export interface AuditLogItem {
  id: string
  occurredAt: string
  tenantId: string | null
  userId: string | null
  userName: string | null
  actingAs: string | null
  action: string
  entityType: string | null
  entityId: string | null
  oldValues: string | null
  newValues: string | null
  ipAddress: string | null
  correlationId: string | null
}

// ---- Requests --------------------------------------------------------------------------------------------------

/** POST /api/v1/registration (self-service; the business starts pending until a Super Admin approves it). */
export interface RegisterTenantRequest {
  businessName: string
  legalName?: string | null
  tenantCode: string
  admin: TenantAdminInput
}

export interface RegistrationResult {
  tenantId: string
  tenantCode: string
  status: string
}

/** POST /api/v1/platform/tenants */
export interface CreateTenantRequest {
  tenantCode: string
  legalName: string
  displayName: string
  planCode?: string | null
  admin: TenantAdminInput
}

/** PUT /api/v1/settings/business and /api/v1/platform/tenants/{id}/profile */
export interface UpdateBusinessProfileRequest {
  legalName: string
  displayName: string
  addressLine1: string | null
  addressLine2: string | null
  city: string | null
  postalCode: string | null
  phone: string | null
  email: string | null
  timeZone: string | null
  fiscalYearStartMonth: number | null
}

/** PUT /api/v1/settings/gst */
export interface UpdateGstProfileRequest {
  gstScheme: BusinessProfile['gstScheme']
  gstin: string | null
  pan: string | null
  stateCode: string | null
}

export interface UpdateUserRequest {
  fullName: string
  email: string | null
  phone: string | null
  defaultBranchId: string | null
}

// ---- Products (Phase 2) ----------------------------------------------------------------------------------------

export type ProductStatus = 'active' | 'inactive' | 'archived'
export type TrackingMode = 'none' | 'batch' | 'serial'
export type BarcodeSymbology = 'ean13' | 'ean8' | 'upca' | 'code128' | 'qr'

/** GET /api/v1/categories: two levels; parentId null for a top-level category. */
export interface CategoryView {
  id: string
  parentId: string | null
  name: string
  isActive: boolean
  /** Products not archived. */
  productCount: number
}

export interface SaveCategoryRequest {
  name: string
  parentId?: string | null
}

/** GET /api/v1/units. uqcCode is the GST Unique Quantity Code printed on invoices and returns. */
export interface UnitView {
  id: string
  code: string
  name: string
  decimalPlaces: number
  uqcCode: string | null
  isSystem: boolean
  isActive: boolean
}

export interface CreateUnitRequest {
  code: string
  name: string
  decimalPlaces?: number | null
  uqcCode?: string | null
}

export interface UpdateUnitRequest {
  name: string
  decimalPlaces?: number | null
  uqcCode?: string | null
}

/** Query of GET /api/v1/products. status: active | inactive | archived | all (default: not archived). */
export interface ProductListQuery {
  q?: string
  categoryId?: string
  status?: ProductStatus | 'all'
  /** name | sku | price | updated, with a leading - for descending. */
  sort?: string
  page?: number
  pageSize?: number
}

export interface ProductListItem {
  id: string
  sku: string
  name: string
  categoryId: string | null
  categoryName: string | null
  baseUnitCode: string
  sellingPrice: number
  mrp: number | null
  gstRate: number
  status: ProductStatus
  primaryBarcode: string | null
  hasImage: boolean
}

/** GET /api/v1/products/lookup?q=: search-as-you-type and barcode scans (active products, up to 20). */
export interface ProductLookupItem {
  id: string
  sku: string
  name: string
  baseUnitCode: string
  sellingPrice: number
  mrp: number | null
  gstRate: number
  primaryBarcode: string | null
  /** Set when q was a barcode: the code, and the pack unit it belongs to (null = base unit). */
  matchedBarcode: string | null
  matchedUnitId: string | null
}

export interface ProductUnitView {
  unitId: string
  unitCode: string
  /** How many base units one of this unit holds, e.g. 12 PCS in a BOX. */
  conversionFactor: number
  sellingPrice: number | null
  isDefaultSale: boolean
  isDefaultPurchase: boolean
}

export interface ProductBarcodeView {
  code: string
  symbology: BarcodeSymbology
  /** The pack the barcode is printed on; null = the base unit. */
  unitId: string | null
  isPrimary: boolean
}

export interface ProductDetail {
  id: string
  sku: string
  name: string
  description: string | null
  categoryId: string | null
  baseUnitId: string
  baseUnitCode: string
  /** null when the user may not see costs (products.cost.view). */
  purchasePrice: number | null
  sellingPrice: number
  minSellingPrice: number | null
  mrp: number | null
  priceIncludesTax: boolean
  gstRate: number
  hsnCode: string | null
  minStockLevel: number | null
  maxStockLevel: number | null
  trackingMode: TrackingMode
  trackExpiry: boolean
  status: ProductStatus
  hasImage: boolean
  units: ProductUnitView[]
  barcodes: ProductBarcodeView[]
  /** Send back on update; a 409 concurrent_edit means someone else saved in between. */
  version: number
  createdAt: string
  updatedAt: string | null
}

export interface ProductUnitRequest {
  unitId: string
  conversionFactor: number
  sellingPrice?: number | null
  isDefaultSale: boolean
  isDefaultPurchase: boolean
}

export interface ProductBarcodeRequest {
  code: string
  symbology?: BarcodeSymbology | null
  unitId?: string | null
  isPrimary: boolean
}

/**
 * POST /api/v1/products and PUT /api/v1/products/{id}. On update, purchasePrice, units and barcodes left out (undefined)
 * keep their current values; sku left empty is generated on create (P00001…).
 */
export interface SaveProductRequest {
  sku?: string | null
  name: string
  description?: string | null
  categoryId?: string | null
  baseUnitId: string
  purchasePrice?: number | null
  sellingPrice: number
  minSellingPrice?: number | null
  mrp?: number | null
  priceIncludesTax?: boolean
  gstRate: number
  hsnCode?: string | null
  minStockLevel?: number | null
  maxStockLevel?: number | null
  trackingMode?: TrackingMode
  trackExpiry?: boolean
  units?: ProductUnitRequest[]
  barcodes?: ProductBarcodeRequest[]
  version?: number
}

export interface ImportRowError {
  /** Line in the file (the header is line 1). */
  row: number
  column: string | null
  message: string
}

/** POST /api/v1/products/import?dryRun=&updateExisting= (multipart, field "file"). */
export interface ImportResult {
  totalRows: number
  created: number
  updated: number
  categoriesCreated: number
  errors: ImportRowError[]
  committed: boolean
}

/** GST rates the API accepts (percent). */
export const GST_RATES = [0, 0.1, 0.25, 1.5, 3, 5, 12, 18, 28, 40] as const
