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
