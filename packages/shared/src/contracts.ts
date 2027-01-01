import type { PagedResult } from './paging.ts'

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

/** GET /auth/two-factor: on or off, and how many unused backup codes are left. */
export interface TwoFactorStatus {
  enabled: boolean
  backupCodesLeft: number
}

/** POST /auth/two-factor/backup-codes: new one-time codes, shown this once (only their hashes are kept). */
export interface BackupCodeList {
  codes: string[]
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
  /** photoId: the profile picture's file id (it changes when the picture is replaced), or null. */
  user: { id: string; fullName: string; userName: string; email: string | null; isPlatformAdmin: boolean; twoFactorEnabled: boolean; photoId?: string | null; backupCodesLeft?: number; /** The screens' language: en, te or hi. */ language?: string }
  tenant: {
    id: string
    code: string
    displayName: string
    legalName: string
    gstScheme: string
    stateCode: string | null
    currencyCode: string
    timeZone: string
    /** The business logo's file id (it changes when the logo is replaced), or null. */
    logoId?: string | null
    /** general, grocery, food or electrical (ADR 0032): changes some words on the screens. Older servers send none. */
    businessType?: string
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
  /** The profile picture's file id, or null. */
  photoId?: string | null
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
  /** How many users have the role. */
  userCount?: number
}

/** POST /roles, PUT /roles/{code}: a business's own role. */
export interface SaveRoleRequest {
  name: string
  description: string | null
  permissions: string[]
}

export interface PermissionView {
  code: string
  featureCode: string | null
  description: string | null
  featureEnabled: boolean
  /** The feature area (Catalog, Inventory, Sales, …) or General. */
  department?: string
  /** Only shows things: part of a department's "View only" level. */
  isView?: boolean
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
  /** The business logo's file id, or null. */
  logoId?: string | null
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
  /** general, grocery, food or electrical (ADR 0032). */
  businessType?: string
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
  /** How many businesses are on this plan. */
  tenantCount?: number
}

/** POST /api/v1/platform/plans and PUT /api/v1/platform/plans/{code}. Core features are added by the server. */
export interface SavePlanRequest {
  code?: string | null
  name: string
  description: string | null
  isDefault: boolean
  features: string[]
}

/** GET /api/v1/platform/features */
export interface FeatureCatalogItem {
  code: string
  name: string
  module: string
  description: string | null
  isCore: boolean
  sortOrder: number
  /** AND of OR groups: every group needs one of its features. */
  requiresAll: string[][]
}

// ---- Platform overview (Super Admin) ---------------------------------------------------------------------------

/** GET /api/v1/platform/dashboard. Counts only; no business data. */
export interface PlatformDashboard {
  businesses: { total: number; pending: number; active: number; suspended: number; deactivated: number; newLast30Days: number }
  users: { total: number; active: number; signedInToday: number; signedInLast7Days: number }
  /** planCode null: businesses with no plan. */
  plans: { planCode: string | null; planName: string | null; tenants: number }[]
  waiting: TenantSummary[]
  newest: TenantSummary[]
}

/** GET /api/v1/platform/tenants/{id}/usage. Counts, storage and last activity only. */
export interface TenantUsage {
  tenantId: string
  users: number
  activeUsers: number
  branches: number
  warehouses: number
  products: number
  activeProducts: number
  customers: number
  invoices: number
  invoicesLast30Days: number
  devices: number
  storedFiles: number
  storageBytes: number
  featuresOn: number
  lastSignInAt: string | null
  lastActivityAt: string | null
}

/** GET /api/v1/platform/system */
export interface SystemStatus {
  appVersion: string
  environment: string
  serverTime: string
  startedAt: string
  database: { ok: boolean; version: string | null; sizeBytes: number | null; problem: string | null }
  messages: { emailsWaiting: number; emailsFailedLast7Days: number; whatsAppWaiting: number; whatsAppFailedLast7Days: number }
  storedFiles: number
  storageBytes: number
  platformEmailConfigured: boolean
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
  /** general (default), grocery, food or electrical (ADR 0032). */
  businessType?: string | null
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
  brand: string | null
  model: string | null
  /** The picture's id (changes when it is replaced); null without one. */
  imageId?: string | null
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
  /** The product's picture (changes when the picture changes); null when there is none. */
  imageId: string | null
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
  /** The picture's id (changes when the picture changes); null when there is none. */
  imageId: string | null
  priorityOrder: number | null
  brand: string | null
  model: string | null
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
  /** Whole number 0–99999; smaller first in product pictures. Null counts as 0 (first), then by name. */
  priorityOrder?: number | null
  /** Free text, up to 100 characters each; searchable. */
  brand?: string | null
  model?: string | null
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

// ---- Inventory (Phase 3) -------------------------------------------------------------------------------------------

export type StockLevel = 'ok' | 'low' | 'out'
export type AdjustmentType = 'opening' | 'stock_in' | 'stock_out' | 'damage' | 'expiry' | 'correction' | 'physical_count'
export type AdjustmentStatus = 'draft' | 'posted' | 'cancelled'

/** GET /api/v1/inventory/warehouses: warehouses the current user may work in. */
export interface WarehouseView {
  id: string
  code: string
  name: string
  branchId: string
  branchName: string
  isDefault: boolean
}

/** GET /api/v1/inventory/stock?q=&warehouseId=&categoryId=&level=low|out|ok|attention&sort=&page=&pageSize= */
export interface StockRow {
  productId: string
  sku: string
  name: string
  categoryName: string | null
  unitCode: string
  unitDecimals: number
  productStatus: ProductStatus
  trackingMode: TrackingMode
  onHand: number
  reserved: number
  available: number
  minStockLevel: number | null
  level: StockLevel
  /** Null without products.cost.view. */
  averageCost: number | null
  stockValue: number | null
  /** The product's picture (changes when the picture changes); null when there is none. */
  imageId: string | null
  categoryId: string | null
  brand?: string | null
  model?: string | null
}

export interface StockSummary {
  productCount: number
  lowCount: number
  outCount: number
  stockValue: number | null
}

export interface StockPositionView {
  warehouseId: string
  warehouseName: string
  batchId: string | null
  batchNo: string | null
  expiryDate: string | null
  onHand: number
  reserved: number
  available: number
  averageCost: number | null
  stockValue: number | null
}

/** GET /api/v1/inventory/products/{id}/stock */
export interface ProductStockView {
  productId: string
  sku: string
  name: string
  baseUnitId: string
  unitCode: string
  unitDecimals: number
  trackingMode: TrackingMode
  trackExpiry: boolean
  minStockLevel: number | null
  onHand: number
  available: number
  level: StockLevel
  stockValue: number | null
  positions: StockPositionView[]
}

export interface MovementView {
  id: string
  occurredAt: string
  type: string
  productId: string
  sku: string
  productName: string
  warehouseId: string
  warehouseName: string
  batchNo: string | null
  /** Signed, in the base unit. */
  quantity: number
  enteredUnitCode: string | null
  enteredQuantity: number | null
  unitCost: number | null
  totalCost: number | null
  balanceAfter: number
  /** On the stock card only: the balance of the selection after this movement. */
  runningBalance: number | null
  referenceType: string
  referenceId: string
  referenceNo: string | null
  reason: string | null
  isReversal: boolean
  createdByName: string | null
}

/** GET /api/v1/inventory/products/{id}/card?warehouseId=&from=&to=&page=&pageSize= */
export interface StockCardView {
  product: ProductStockView
  from: string | null
  to: string | null
  opening: number
  quantityIn: number
  quantityOut: number
  closing: number
  movements: PagedResult<MovementView>
}

export interface BatchView {
  id: string
  productId: string
  batchNo: string
  mfgDate: string | null
  expiryDate: string | null
  mrp: number | null
  onHand: number
  daysToExpiry: number | null
}

/** GET /api/v1/inventory/expiring?days=&warehouseId= */
export interface ExpiringBatchView {
  batchId: string
  batchNo: string
  expiryDate: string
  /** Negative once expired. */
  daysToExpiry: number
  productId: string
  sku: string
  productName: string
  unitCode: string
  warehouseId: string
  warehouseName: string
  onHand: number
  stockValue: number | null
}

export interface AdjustmentListItem {
  id: string
  adjustmentNo: string
  type: AdjustmentType
  status: AdjustmentStatus
  adjustmentDate: string
  warehouseId: string
  warehouseName: string
  reason: string | null
  lineCount: number
  createdAt: string
  createdByName: string | null
}

export interface AdjustmentLineView {
  id: string
  lineNo: number
  productId: string
  sku: string
  productName: string
  baseUnitCode: string
  unitDecimals: number
  batchId: string | null
  batchNo: string | null
  expiryDate: string | null
  enteredUnitCode: string | null
  enteredQuantity: number | null
  quantity: number
  unitCost: number | null
  lineValue: number | null
  systemQty: number | null
  countedQty: number | null
  variance: number | null
}

export interface AdjustmentView {
  id: string
  adjustmentNo: string
  type: AdjustmentType
  status: AdjustmentStatus
  adjustmentDate: string
  warehouseId: string
  warehouseName: string
  categoryId: string | null
  categoryName: string | null
  reason: string | null
  postedAt: string | null
  postedByName: string | null
  cancelledAt: string | null
  cancelledByName: string | null
  cancelReason: string | null
  lineCount: number
  totalValue: number | null
  createdAt: string
  createdByName: string | null
  lines: AdjustmentLineView[]
}

/** A line: quantity in unitId (base unit when null); a correction is signed. Batch-tracked products need batchId or batchNo. */
export interface AdjustmentLineRequest {
  productId: string
  unitId?: string | null
  quantity: number
  unitCost?: number | null
  batchId?: string | null
  batchNo?: string | null
  mfgDate?: string | null
  expiryDate?: string | null
}

/** POST /api/v1/inventory/adjustments: 201 when posted, 200 with the same document when requestId was already used. */
export interface CreateAdjustmentRequest {
  type: Exclude<AdjustmentType, 'physical_count'>
  warehouseId: string
  date?: string | null
  reason?: string | null
  requestId: string
  lines: AdjustmentLineRequest[]
}

export interface CountProgress {
  lines: number
  counted: number
  withVariance: number
}

/** GET /api/v1/inventory/counts/{id}/lines?q=&filter=all|counted|uncounted|variance */
export interface CountLinesPage {
  progress: CountProgress
  lines: PagedResult<AdjustmentLineView>
}

export interface CountEntry {
  productId: string
  batchId: string | null
  /** Null clears the count of the line. */
  countedQty: number | null
}

export interface MovedDuringCount {
  productId: string
  sku: string
  productName: string
  quantity: number
}

export interface CountPosted {
  adjustment: AdjustmentView
  movedDuringCount: MovedDuringCount[]
}

export interface InventorySettings {
  allowNegativeStock: boolean
}

/** Details of a 409 insufficient_stock problem. */
export interface StockShortage {
  productId: string
  warehouseId: string
  batchId: string | null
  available: number
  requested: number
}

// ---- Sales and billing (Phase 5 part A) ----------------------------------------------------------------------------

export type CustomerType = 'retail' | 'wholesale' | 'business'
export type InvoiceType = 'tax_invoice' | 'bill_of_supply'
export type InvoiceStatus = 'posted' | 'cancelled'
export type PaymentStatus = 'unpaid' | 'partial' | 'paid'
export type PaymentKind = 'receipt' | 'advance' | 'refund'
export type PaymentMethodType = 'cash' | 'upi' | 'card' | 'bank' | 'other'

export interface CustomerListItem {
  id: string
  code: string | null
  name: string
  phone: string | null
  gstin: string | null
  customerType: CustomerType
  creditLimit: number | null
  balance: number
  isActive: boolean
}

export interface CustomerView {
  id: string
  code: string | null
  name: string
  phone: string | null
  email: string | null
  gstin: string | null
  stateCode: string | null
  addressLine1: string | null
  addressLine2: string | null
  city: string | null
  postalCode: string | null
  customerType: CustomerType
  creditLimit: number | null
  openingBalance: number
  /** Positive: the customer owes; negative: the business owes them (advance or refund due). */
  balance: number
  creditAvailable: number | null
  unusedCredit: number
  isActive: boolean
  version: number
}

export interface CustomerRequest {
  code?: string | null
  name: string
  phone?: string | null
  email?: string | null
  gstin?: string | null
  stateCode?: string | null
  addressLine1?: string | null
  addressLine2?: string | null
  city?: string | null
  postalCode?: string | null
  customerType?: CustomerType
  creditLimit?: number | null
  openingBalance?: number | null
  isActive?: boolean
  version?: number
}

export interface LedgerEntryView {
  id: string
  entryDate: string
  entryType: 'opening' | 'invoice' | 'invoice_cancel' | 'receipt' | 'refund'
  debit: number
  credit: number
  balanceAfter: number
  referenceType: string
  referenceId: string
  referenceNo: string | null
  narration: string | null
}

export interface CustomerLedgerView {
  customer: CustomerView
  entries: PagedResult<LedgerEntryView>
}

export interface CustomerPick {
  id: string
  name: string
  phone: string | null
  gstin: string | null
  stateCode: string | null
  balance: number
  creditAvailable: number | null
  unusedCredit: number
}

export interface PaymentMethodView {
  id: string
  code: string
  name: string
  methodType: PaymentMethodType
  requiresReference: boolean
}

export interface SalesSettings {
  roundOff: boolean
  discountLimitPercent: number
  allowPriceEdit: boolean
  /** The business UPI ID (e.g. shop@okhdfcbank): the payment screen shows a UPI QR code for it. */
  upiId?: string | null
  /** The name UPI apps show the customer; the business name when empty. */
  upiPayeeName?: string | null
  /** The closing line of WhatsApp messages typed in for the cashier (used when WhatsApp is not connected). */
  whatsAppFooter?: string | null
}

export interface BillingWarehouse {
  id: string
  name: string
  branchId: string
  branchName: string
  stateCode: string | null
  isDefault: boolean
}

export interface BillingSetup {
  warehouses: BillingWarehouse[]
  paymentMethods: PaymentMethodView[]
  settings: SalesSettings
  chargeTax: boolean
  invoiceType: InvoiceType
  sellerStateCode: string | null
  canOverridePrice: boolean
  canDiscountAboveLimit: boolean
  canManageCustomers: boolean
  /** Active categories with active products: the tabs of the billing screen. */
  categories: SaleCategory[]
  /** What is sent to customers by itself (WhatsApp, e-mail). */
  messaging?: MessagingStatus | null
}

export interface SaleCategory {
  id: string
  name: string
  productCount: number
}

export interface SaleUnit {
  unitId: string
  code: string
  decimals: number
  factor: number
  price: number
  minPrice: number | null
  mrp: number | null
  isDefault: boolean
}

export interface SaleBatch {
  id: string
  batchNo: string
  expiryDate: string | null
  available: number
}

export interface SaleProduct {
  id: string
  sku: string
  name: string
  hsnCode: string | null
  gstRate: number
  priceIncludesTax: boolean
  trackingMode: 'none' | 'batch' | 'serial'
  available: number
  units: SaleUnit[]
  batches: SaleBatch[]
  matchedBarcode: string | null
  matchedUnitId: string | null
  categoryId: string | null
  /** Changes when the picture changes; null when there is none. */
  imageId: string | null
  brand?: string | null
  model?: string | null
}

export interface InvoiceLineRequest {
  productId: string
  unitId?: string | null
  batchId?: string | null
  quantity: number
  unitPrice?: number | null
  discountPercent?: number | null
  discountAmount?: number | null
}

export interface PaymentLineRequest {
  paymentMethodId: string
  amount: number
  reference?: string | null
}

export interface CreateInvoiceRequest {
  clientTransactionId: string
  warehouseId: string
  customerId?: string | null
  customerName?: string | null
  customerPhone?: string | null
  lines: InvoiceLineRequest[]
  invoiceDiscount?: number | null
  payments: PaymentLineRequest[]
  useCredit?: boolean
  notes?: string | null
  /** A walk-in customer's e-mail: the bill is e-mailed there when the business sends bills by itself. */
  customerEmail?: string | null
}

export interface InvoiceListItem {
  id: string
  invoiceNo: string
  invoiceDate: string
  createdAt: string
  invoiceType: InvoiceType
  status: InvoiceStatus
  paymentStatus: PaymentStatus
  customerId: string | null
  customerName: string | null
  customerPhone: string | null
  lineCount: number
  grandTotal: number
  amountPaid: number
  amountDue: number
}

export interface InvoiceLineView {
  lineNo: number
  productId: string
  productName: string
  hsnCode: string | null
  batchNo: string | null
  expiryDate: string | null
  unitCode: string
  quantity: number
  mrp: number | null
  unitPrice: number
  priceOverridden: boolean
  discountPercent: number
  discountAmount: number
  invoiceDiscountShare: number
  taxableAmount: number
  gstRate: number
  cgstAmount: number
  sgstAmount: number
  igstAmount: number
  lineTotal: number
}

export interface InvoicePaymentView {
  paymentId: string
  receiptNo: string
  method: string
  amount: number
  reference: string | null
  at: string
  released: boolean
}

export interface TaxSummaryRow {
  rate: number
  taxable: number
  cgst: number
  sgst: number
  igst: number
}

export interface SellerView {
  name: string
  gstin: string | null
  pan: string | null
  stateCode: string | null
  address: string | null
  phone: string | null
  branchName: string
}

export interface InvoiceView {
  id: string
  invoiceNo: string
  invoiceType: InvoiceType
  invoiceDate: string
  createdAt: string
  createdByName: string | null
  status: InvoiceStatus
  paymentStatus: PaymentStatus
  seller: SellerView
  warehouseId: string
  customerId: string | null
  customerName: string | null
  customerPhone: string | null
  customerGstin: string | null
  billingAddress: string | null
  placeOfSupply: string
  isInterstate: boolean
  lines: InvoiceLineView[]
  taxSummary: TaxSummaryRow[]
  subtotal: number
  itemDiscountTotal: number
  invoiceDiscount: number
  taxableAmount: number
  cgstAmount: number
  sgstAmount: number
  igstAmount: number
  roundOff: number
  grandTotal: number
  amountPaid: number
  amountDue: number
  payments: InvoicePaymentView[]
  notes: string | null
  cancelledAt: string | null
  cancelReason: string | null
  canCancel: boolean
}

export interface CancelInvoiceRequest {
  reason: string
  /** Pay the money back now instead of keeping it as customer credit (a walk-in is always refunded). */
  refund?: boolean
  refundMethodId?: string | null
}

export interface CollectPaymentRequest {
  clientTransactionId: string
  customerId: string
  paymentMethodId: string
  amount: number
  reference?: string | null
  invoiceId?: string | null
}

export interface PaymentAllocationView {
  invoiceId: string
  invoiceNo: string
  amount: number
  released: boolean
}

export interface PaymentView {
  id: string
  receiptNo: string
  paymentKind: PaymentKind
  paymentDate: string
  customerId: string | null
  customerName: string | null
  method: string
  amount: number
  unallocated: number
  reference: string | null
  allocations: PaymentAllocationView[]
}

export interface PaymentCollected {
  payment: PaymentView
  created: boolean
  customerBalance: number
}

// ---- Reports and dashboard (Phase 7) -----------------------------------------------------------------------------

/** Filters a report accepts: dates (from/to), warehouse, category, customer, days, search, who (whose sales). */
export type ReportFilter = 'dates' | 'warehouse' | 'category' | 'customer' | 'days' | 'search' | 'who'

/**
 * Whose sales a report or the dashboard counts: only the user's own bills, or everybody's. Everyone needs
 * reports.all_users (and sales.view); the server gives anybody else their own sales whatever they ask for.
 */
export type ReportWho = 'mine' | 'all'

export type ReportValueType = 'text' | 'date' | 'datetime' | 'number' | 'quantity' | 'money' | 'percent'

export interface ReportInfo {
  code: string
  name: string
  group: string
  description: string
  filters: ReportFilter[]
  defaultDays: number | null
}

export interface ReportOption {
  id: string
  name: string
}

export interface ReportCatalogView {
  reports: ReportInfo[]
  warehouses: ReportOption[]
  categories: ReportOption[]
  /** The user may pick Everyone on reports with the who filter. */
  canSeeEveryone: boolean
}

/** A column; `link` (product, customer, invoice) uses the row's `{link}Id`. */
export interface ReportColumn {
  key: string
  label: string
  type: ReportValueType
  link: 'product' | 'customer' | 'invoice' | null
}

export interface ReportFigure {
  label: string
  value: number
  type: ReportValueType
}

export type ReportValue = string | number | null

export interface ReportResult {
  code: string
  name: string
  from: string | null
  to: string | null
  days: number | null
  subject: string | null
  columns: ReportColumn[]
  rows: Record<string, ReportValue>[]
  totals: Record<string, ReportValue> | null
  summary: ReportFigure[]
  notes: string[]
  page: number
  pageSize: number
  totalCount: number
  generatedAt: string
  /** Whose sales the report counted; null for reports that are not per person (stock, customer ledger). */
  who: ReportWho | null
}

export interface SalesFigure {
  amount: number
  bills: number
}

/** Sales in one period of a trend: a day, a week (from Monday) or a month. */
export interface SalesPeriod {
  start: string
  label: string
  amount: number
  bills: number
}

/** Dashboard sales trends: the last 14 days, 8 weeks and 6 months. */
export interface SalesTrends {
  daily: SalesPeriod[]
  weekly: SalesPeriod[]
  monthly: SalesPeriod[]
}

export type DashboardStockLevel = 'ok' | 'low' | 'out' | 'unknown'

/** A best seller this month, with its stock (level 'unknown' when the user cannot see stock). */
export interface TopProduct {
  productId: string
  name: string
  sku: string
  category: string | null
  quantity: number
  unitCode: string
  sellingPrice: number
  amount: number
  available: number
  level: DashboardStockLevel
}

/** A product out of stock or at or below its minimum. */
export interface StockAlert {
  productId: string
  name: string
  sku: string
  unitCode: string
  available: number
  minStock: number | null
  level: 'low' | 'out'
}

export interface CategoryValue {
  name: string
  value: number
}

/** Dashboard cards; null when the business lacks the feature or the user the permission. */
export interface DashboardView {
  today: string
  products: number | null
  categories: number | null
  availableStock: number | null
  stockValue: number | null
  healthyStock: number | null
  lowStock: number | null
  outOfStock: number | null
  stockAlerts: StockAlert[] | null
  stockValueByCategory: CategoryValue[] | null
  todaySales: SalesFigure | null
  weekSales: SalesFigure | null
  monthSales: SalesFigure | null
  yearSales: SalesFigure | null
  monthGrossProfit: number | null
  monthMargin: number | null
  customerDues: number | null
  customersWithDues: number | null
  salesTrends: SalesTrends | null
  topProducts: TopProduct[] | null
  /** Whose sales the sales cards count. */
  who: ReportWho
  /** The user may switch the sales cards to Everyone. */
  canSeeEveryone: boolean
}

// ---- Notifications (Phase 7) ----

export type NotificationType =
  | 'new_bill'
  | 'bill_cancelled'
  | 'payment_received'
  | 'low_stock'
  | 'out_of_stock'
  | 'daily_summary'
  | 'stock_mismatch'
  | 'email_failed'
  | 'whatsapp_failed'
  | 'sync_conflict'
  | 'password_help'

export type NotificationSeverity = 'info' | 'warning' | 'critical'

/** One of the signed-in user's own notifications. */
export interface NotificationItem {
  id: string
  type: NotificationType
  severity: NotificationSeverity
  title: string
  body: string
  /** What it is about, to open it: sales_invoice, sales_payment or product. */
  entityType: string | null
  entityId: string | null
  createdAt: string
  readAt: string | null
}

export interface UnreadCount {
  count: number
}

/** Which notifications the business sends, the time of the daily summary, and automatic bill e-mails. */
export interface NotificationSettings {
  newBill: boolean
  billCancelled: boolean
  paymentReceived: boolean
  lowStock: boolean
  dailySummary: boolean
  /** "HH:mm", in the business's time zone. */
  dailySummaryTime: string
  emailBillsAutomatically: boolean
  /** Send every bill on the customer's WhatsApp, when WhatsApp is connected and the number is a mobile. */
  whatsAppBillsAutomatically: boolean
  /** Send payment receipts on WhatsApp (needs the receipt template). */
  whatsAppReceiptsAutomatically: boolean
}

export type EmailSecurity = 'starttls' | 'ssl' | 'none'

/** The business's mailbox for sending bills. The password is never sent back; hasPassword says whether one is saved. */
export interface EmailSettingsView {
  configured: boolean
  host: string | null
  port: number
  security: EmailSecurity
  userName: string | null
  hasPassword: boolean
  fromAddress: string | null
  fromName: string | null
}

export interface UpdateEmailSettingsRequest {
  /** Empty turns e-mail off and forgets the mailbox. */
  host: string
  port: number
  security: EmailSecurity
  userName: string | null
  /** null keeps the saved password; "" removes it. */
  password: string | null
  fromAddress: string | null
  fromName: string | null
}

export type EmailStatus = 'pending' | 'sent' | 'failed'

export interface EmailStatusView {
  id: string
  kind: 'invoice' | 'test'
  toAddress: string
  status: EmailStatus
  attempts: number
  lastError: string | null
  createdAt: string
  sentAt: string | null
}

// ---- WhatsApp (Meta WhatsApp Cloud API, the business's own WhatsApp Business number) ----

/** The WhatsApp connection. The access token is never sent back; hasAccessToken says whether one is saved. */
export interface WhatsAppSettingsView {
  configured: boolean
  phoneNumberId: string | null
  hasAccessToken: boolean
  billTemplate: string | null
  receiptTemplate: string | null
  reminderTemplate: string | null
  languageCode: string
}

export interface UpdateWhatsAppSettingsRequest {
  /** Empty disconnects WhatsApp. */
  phoneNumberId: string
  /** null keeps the saved token; "" removes it. */
  accessToken: string | null
  billTemplate: string | null
  receiptTemplate: string | null
  reminderTemplate: string | null
  languageCode: string | null
}

export interface WhatsAppStatusView {
  id: string
  kind: 'invoice' | 'receipt' | 'reminder' | 'test'
  /** 91 and the ten digits. */
  toNumber: string
  status: EmailStatus
  attempts: number
  lastError: string | null
  createdAt: string
  sentAt: string | null
}

/** What the screens can send to customers, and what goes out by itself. */
export interface MessagingStatus {
  whatsAppReady: boolean
  whatsAppBillsAutomatic: boolean
  whatsAppReceiptsAutomatic: boolean
  whatsAppReminders: boolean
  emailReady: boolean
  emailBillsAutomatic: boolean
}

/** A picture's file id after it was changed; null when it was removed. */
export interface PictureView {
  pictureId: string | null
}

// ---- Offline billing and sync (Phase 9 part B, docs/design/05) ----

/** Business settings for offline billing on phones. */
export interface OfflineSettings {
  /** Offline sales may take stock below zero (they are flagged); when off such a sale waits for a manager. */
  allowNegativeStock: boolean
  /** How long a phone may be unlocked with its PIN without signing in online (1 to 720 hours). */
  graceHours: number
}

export interface RegisterDeviceRequest {
  deviceUid: string
  name: string
  platform: 'android' | 'ios'
  appVersion: string | null
}

/** The phone's own bill series: numbers are prefix + 4 digits, from nextNumber. */
export interface DeviceRegistration {
  deviceId: string
  seriesCode: string
  fiscalYear: number
  prefix: string
  nextNumber: number
  settings: OfflineSettings
}

export interface DeviceListItem {
  id: string
  name: string
  platform: string
  appVersion: string | null
  seriesCode: string
  registeredBy: string
  lastUser: string | null
  lastSyncAt: string | null
  createdAt: string
  revokedAt: string | null
  openConflicts: number
  offlineBills: number
}

export interface SyncBarcode {
  code: string
  unitId: string | null
}

export interface SyncProduct {
  id: string
  sku: string
  name: string
  hsnCode: string | null
  gstRate: number
  priceIncludesTax: boolean
  trackingMode: string
  isActive: boolean
  categoryId: string | null
  imageId: string | null
  units: SaleUnit[]
  barcodes: SyncBarcode[]
  /** Smaller first in the picture tiles; null counts as 0 (first). */
  priorityOrder?: number | null
  brand?: string | null
  model?: string | null
  description?: string | null
  categoryName?: string | null
}

/** Available stock (all batches) of a product in a warehouse, in the base unit. */
export interface SyncStock {
  warehouseId: string
  productId: string
  available: number
}

export interface SyncCustomer {
  id: string
  name: string
  phone: string | null
  email: string | null
  gstin: string | null
  stateCode: string | null
  currentBalance: number
  creditLimit: number | null
  creditAvailable: number | null
  unusedCredit: number
  isActive: boolean
}

export interface SyncPull {
  changes: { products: SyncProduct[]; stock: SyncStock[]; customers: SyncCustomer[] }
  cursor: string
  hasMore: boolean
  /** The phone must forget its copy and keep what this download sends (first download, or the user's warehouses changed). */
  reset: boolean
  setup: BillingSetup
  settings: OfflineSettings
  serverTime: string
}

export type SyncOperationType = 'customer.create' | 'sales_invoice.create' | 'sales_payment.create'
export type SyncStatus = 'received' | 'applied' | 'duplicate' | 'conflict' | 'rejected' | 'resolved'
export type SyncConflictType =
  | 'insufficient_stock'
  | 'credit_limit'
  | 'price_or_discount'
  | 'number_taken'
  | 'feature_off'
  | 'no_permission'
  | 'device_revoked'
  | 'blocked'
  | 'invalid'
  | 'reused_id'

export interface SyncOperationRequest {
  clientTransactionId: string
  deviceSequence: number
  operation: SyncOperationType
  deviceCreatedAt: string
  payload: Record<string, unknown>
}

export interface SyncOperationResult {
  clientTransactionId: string
  status: SyncStatus
  outcome: { serverId: string | null; number: string | null; warnings: string[] } | null
  problem: { type: SyncConflictType; message: string; blockedBy: string | null; resolution: 'accepted' | 'rejected' | null; resolutionNotes: string | null } | null
}

export interface SyncPushResult {
  results: SyncOperationResult[]
  serverTime: string
}

export interface SyncConflictListItem {
  id: string
  clientTransactionId: string
  operation: SyncOperationType
  status: SyncStatus
  type: SyncConflictType | null
  message: string
  summary: string
  amount: number | null
  deviceId: string
  deviceName: string
  seriesCode: string
  userName: string
  deviceCreatedAt: string
  receivedAt: string
  blockedBy: string | null
  resolution: 'accepted' | 'rejected' | null
  resolutionNotes: string | null
  resolvedBy: string | null
  resolvedAt: string | null
  resultNumber: string | null
}

export interface SyncConflictView {
  item: SyncConflictListItem
  payload: Record<string, unknown>
  details: Record<string, unknown> | null
  warnings: string[]
}

// ---- Forgot password ------------------------------------------------------------------------------------------------

/** POST /auth/forgot-password: the user name or e-mail. The answer is always 204, whether or not the account exists. */
export interface ForgotPasswordRequest {
  login: string
}

/** POST /auth/reset-password: the 6-digit code from the e-mail and the new password. */
export interface ResetPasswordWithCodeRequest {
  login: string
  code: string
  newPassword: string
}
