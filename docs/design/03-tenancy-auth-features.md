# 03 · Multi-Tenant Isolation, Authentication/Authorization, Feature Management

Status: **Draft for review** · Covers items 5, 6, 7 and 8 of the First Task.

---

## 1. Multi-tenant isolation strategy

### 1.1 Model

**Shared database, shared schema, `tenant_id` on every tenant-owned row.** This is cheapest to run and is the right fit for many small tenants. A large tenant can be moved to its own database later, because every row already carries its tenant.

### 1.2 Where the tenant comes from

```mermaid
sequenceDiagram
  participant C as Client (web/mobile)
  participant API as API middleware
  participant TC as TenantContext (scoped)
  participant DB as PostgreSQL
  C->>API: Authorization: Bearer <JWT>
  API->>API: Validate signature, expiry, issuer, audience
  API->>API: Read claim "tid" (tenant id), "sid" (session id), "sub" (user id)
  API->>TC: Look up tenant status (cached 60s): must be ACTIVE
  API->>TC: Check session not revoked (security stamp / sid cache)
  TC-->>API: TenantContext{TenantId, UserId, IsPlatformAdmin}
  API->>DB: On connection open: set_config('app.tenant_id', TenantId)
  Note over API,DB: Any tenantId in route, query or body is IGNORED for scoping.<br/>A body field named tenantId is rejected by the DTO (it doesn't exist).
```

Rules:

1. The **only** source of tenant identity is the signed JWT claim `tid`, which was issued at login from the user's database row.
2. Request DTOs never have a `TenantId` property, so mass assignment is impossible.
3. A Super Admin token has no `tid`. Platform endpoints take the target tenant as a **route parameter** (`/platform/tenants/{tenantId}/features`), are allowed only by the `PlatformAdmin` policy, and are written to the audit log with `acting_as = super_admin`.
4. Suspended or deactivated tenants: every request from their users gets `403 tenant_inactive`, and refresh is refused. The cache TTL is 60 s, and suspension also clears the cache entry immediately.

### 1.3 Four layers of protection

| Layer | Mechanism | Catches |
|---|---|---|
| 1. API | Tenant derived from the JWT only; no tenant field in DTOs | Forged tenant ids from clients |
| 2. Application/EF Core | **Global query filter** on every `ITenantOwned` entity: `e => e.TenantId == _tenant.TenantId`. A `SaveChanges` interceptor stamps `TenantId` on insert and **throws** if a modified or deleted entity's `TenantId` differs from the context. `IgnoreQueryFilters()` is banned outside `Platform` code by an analyzer/architecture test. | Developer forgets a `Where` |
| 3. Database FKs | Composite FKs `(tenant_id, parent_id)` | Cross-tenant references, e.g. an invoice line pointing at another tenant's product |
| 4. Database RLS | `tenant_isolation` policy on every tenant table, `FORCE ROW LEVEL SECURITY`, app connects as non-owner role `ims_app` | Raw SQL / Dapper report queries that skip EF filters, and bugs in layers 1–3 |

Lookups by id return **404, not 403**, for another tenant's record, so the API does not reveal that the record exists.

### 1.4 RLS details and caveats

- Session variable: set on each physical connection open by an Npgsql `DbConnectionInterceptor` (`set_config('app.tenant_id', …, false)`). Npgsql runs `DISCARD ALL` when the connection is returned to the pool, so the value never leaks to the next request.
- If PgBouncer in **transaction** pooling mode is introduced later, switch to `SET LOCAL` inside every transaction instead (documented in the ADR).
- Background jobs that work across tenants (expiry scan, daily summary) use the `ims_platform` role (BYPASSRLS) and **must** loop tenant by tenant, setting the tenant context for each one. A helper `ITenantScopeFactory.RunAsTenant(tenantId, …)` makes that the easy path.
- `identity.*` and `platform.*` are not under RLS, because login has to find a user before any tenant is known. Those tables are reached only through the Identity store and platform services, and integration tests cover them.

### 1.5 Tenant lifecycle

`pending → active ↔ suspended → deactivated`. **Data is never hard-deleted** on deactivation (Indian GST law requires records to be kept for about 6 years). A separate, explicit "purge tenant" procedure runs only after the retention period, needs two Super Admin confirmations, and is exported first.

Creating a tenant runs as one transaction: tenant row, default branch and warehouse, default units, payment methods (Cash, UPI, Card, Bank), cash drawer account, document sequences for the current fiscal year, tenant roles, the `tenant_features` rows copied from the chosen plan, and the Tenant Admin user.

---

## 2. Authentication design

### 2.1 Building blocks

- **ASP.NET Core Identity** (user store, PBKDF2-HMAC-SHA512 password hashing with the iteration count raised from the 100k default to the current OWASP figure of 210k or more, lockout, security stamp, 2FA support) mapped onto `identity.*`.
- **Own JWT issuer** inside the API using `Microsoft.IdentityModel.JsonWebTokens`. No Duende IdentityServer, which needs a commercial licence. Tokens are signed with **ES256** and carry a `kid`, so keys can be rotated; the private key comes from a secret file or environment variable.
- Access token lifetime **15 minutes**. Claims: `sub`, `tid`, `sid`, `name`, `amr`, `pa` (platform admin flag). **Permissions are not put in the token.** They are resolved on the server from a cache, so a permission change applies within seconds, not at token expiry.

### 2.2 Login identifier

`normalized_user_name` is **globally unique**. It is the user's email or mobile number. Staff with neither get a generated username in the form `ravi.k@SHOPCODE`. In v1 a user belongs to **exactly one tenant** (see the open questions in 09).

### 2.3 Refresh tokens and sessions

| Aspect | Web | Mobile |
|---|---|---|
| Storage | `HttpOnly; Secure; SameSite=Strict` cookie scoped to `/api/v1/auth`; with **Remember me** off (sign-in page) the browser sends `X-Remember-Me: no` and the cookie gets no expiry, so it ends with the browser | `expo-secure-store` (Keychain / Android Keystore) |
| Lifetime | 7 days sliding, 30 days absolute | 30 days sliding, 90 days absolute (a configurable tenant policy) |
| Access token | In memory only (never in localStorage) | In memory, re-obtained on app start |
| CSRF | Refresh endpoint needs the `X-Requested-With` header and SameSite=Strict | n/a |

- Refresh tokens are 256-bit random values. **Only their SHA-256 hash is stored.**
- **Rotation on every use.** If an already-rotated token is presented again, it is treated as theft: the whole `family_id` is revoked and the session is ended.
- *Session management* screen: lists active sessions (device, IP, last used) and lets the user, or a Tenant Admin for their staff, revoke one or all. Changing a password rotates the security stamp, which ends every session.
- *Login history* (`identity.login_history`) records successes and failures with IP and user agent. Five failures lock the account for 15 minutes.

### 2.4 Password reset without paid services

1. **Tenant Admin resets a staff password** and sets a temporary one; `must_change_password` forces a change at next login. This always works.
2. **Super Admin resets a Tenant Admin's password** the same way. It is audited.
3. **Self-service "Forgot password" by email** is available only when SMTP is configured (any SMTP server, including a free Gmail/Zoho mailbox). It uses Identity's single-use reset token, valid for 30 minutes. If SMTP is not configured, the screen says "Ask your administrator".
4. SMS/WhatsApp OTP is an optional adapter, off by default because it costs money.

### 2.5 Additional recommendation

**Require TOTP two-factor authentication for Super Admin accounts.** Identity supports it, and any authenticator app works (no cost). One stolen Super Admin password would otherwise expose every tenant's configuration.

---

## 3. Authorization design (RBAC)

### 3.1 Every protected request passes four gates, in this order

```mermaid
flowchart LR
  A[1 Authenticated?<br/>valid JWT, session alive] -->|no → 401| X1(( ))
  A --> B[2 Tenant active?<br/>user belongs to tid, tenant status ACTIVE]
  B -->|no → 403 tenant_inactive| X2(( ))
  B --> C["3 Feature enabled for tenant?<br/>incl. dependencies"]
  C -->|no → 403 feature_disabled| X3(( ))
  C --> D["4 User has permission?<br/>role grants + user overrides"]
  D -->|no → 403 permission_denied| X4(( ))
  D --> E[Handler: business validation<br/>and branch scope]
```

Each endpoint declares its requirements:

```csharp
group.MapPost("/purchase-orders", CreatePurchaseOrder)
     .RequireFeature(FeatureCodes.Purchases)
     .RequirePermission(Permissions.Purchases.OrderCreate);
```

`RequireFeature` and `RequirePermission` are endpoint filters backed by `IFeatureGate` and `IPermissionService`. **The same services are also called inside application handlers** for operations that one endpoint triggers in another module. Example: a sales invoice with GST lines calls `IFeatureGate.Ensure(GST)`, and posting it never creates a notification when Notifications is off. So the feature check does not depend only on which URL was called.

A startup test **fails the build** if any `/api/v1` endpoint (other than auth and health) lacks both `RequireFeature` (or an explicit `.AlwaysOn()`) and `RequirePermission`.

### 3.2 Roles and default permission sets

Permissions are fine-grained codes in `module.resource.action` form. A few examples:

| Permission | Owner | Manager | Inventory Mgr | Billing Op | Accountant | Staff |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| `products.manage` | ✓ | ✓ | ✓ | | | |
| `products.view` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `inventory.adjust` | ✓ | ✓ | ✓ | | | |
| `inventory.transfer` | ✓ | ✓ | ✓ | | | |
| `purchases.order.create` | ✓ | ✓ | ✓ | | | |
| `purchases.payment.create` | ✓ | ✓ | | | ✓ | |
| `sales.invoice.create` | ✓ | ✓ | | ✓ | | ✓ |
| `sales.invoice.cancel` | ✓ | ✓ | | | | |
| `sales.price.override` | ✓ | ✓ | | | | |
| `sales.discount.above_limit` | ✓ | ✓ | | | | |
| `sales.payment.collect` | ✓ | ✓ | | ✓ | ✓ | |
| `finance.expense.manage` | ✓ | ✓ | | | ✓ | |
| `finance.cash.close` | ✓ | ✓ | | ✓ | ✓ | |
| `reports.financial.view` | ✓ | ✓ | | | ✓ | |
| `users.manage` | ✓ | | | | | |
| `settings.manage` | ✓ | | | | | |
| `audit.view` | ✓ | | | | | |

The full matrix (about 90 permissions) is seeded in Phase 1 and documented in `docs/permissions.md`.

- **Effective permissions** = union of the user's role grants, plus user-level grants, minus user-level denies, **filtered to permissions whose feature is enabled for the tenant**.
- **Branch scope**: a user who isn't an Owner/Manager sees and acts only in the branches listed in `user_branches`. Handlers apply the branch filter, and branch-scoped queries take the branch from the user's allowed set.
- **Escalation rules**: a Tenant Admin can assign only tenant roles (never `SUPER_ADMIN`). They cannot grant a permission they don't hold, and cannot remove the last Tenant Admin. Every change is audited with old and new values.
- **Custom roles**: the schema supports tenant-defined roles (`roles.tenant_id`). The v1 UI offers the 6 system roles plus per-user overrides, and a custom-role editor comes later.

### 3.3 What the client receives

`GET /api/v1/me/context` returns the user, the tenant profile, the allowed branches, `enabledFeatures[]`, `permissions[]` and a `contextVersion`. The web app and mobile app use it to build menus and route guards. The server repeats every check anyway. When a response carries an `X-Context-Version` header with a newer version, the client refetches the context, which is how feature toggles reach open sessions within one request.

---

## 4. Tenant-based feature management architecture

### 4.1 Feature catalogue (seeded)

| Code | Feature | Module | Core? |
|---|---|---|---|
| `PRODUCTS` | Product Management | Catalog | **core**, cannot be disabled |
| `INVENTORY` | Inventory Management | Inventory | |
| `PURCHASES` | Purchase Management | Purchasing | |
| `SALES` | Sales and Billing | Sales | |
| `CUSTOMERS` | Customer Management | Sales | |
| `SUPPLIERS` | Supplier Management | Purchasing | |
| `GST` | GST Billing | Tax | |
| `FINANCE` | Financial Management | Finance | |
| `MULTI_BRANCH` | Multiple Branches | Organisation | |
| `MULTI_WAREHOUSE` | Multiple Warehouses | Organisation | |
| `BARCODE` | Barcode and QR Code | Catalog | |
| `BATCH_TRACKING` | Batch Tracking | Inventory | |
| `EXPIRY` | Expiry Management | Inventory | |
| `ADVANCED_REPORTS` | Advanced Reports | Reports | |
| `NOTIFICATIONS` | Notifications | System | |
| `MOBILE_APP` | Mobile Application | Mobile | |
| `OFFLINE_BILLING` | Offline Billing | Mobile | |
| `STOCK_TRANSFER` | Stock Transfers | Inventory | |
| `EXPENSES` | Expense Management | Finance | |
| `AUDIT_LOGS` | Audit Logs (viewer) | System | |
| `TWO_FACTOR` | Two-Factor Sign-in | System | Business users may set up an authenticator code. Off stops new set-ups only; users already set up keep entering a code. Super Admins always use it. |

Making Product Management *core* is a proposal. Every other module depends on products, so a tenant without it cannot do anything.

### 4.2 Feature dependency design

Stored in `platform.feature_dependencies` as **AND-of-OR groups**: every group must be satisfied, and a group is satisfied when *any* of its features is on.

| Feature | Requires |
|---|---|
| `INVENTORY` | `PRODUCTS` |
| `SALES` | `PRODUCTS` |
| `PURCHASES` | `PRODUCTS` **and** `SUPPLIERS` |
| `GST` | `SALES` **or** `PURCHASES` |
| `BARCODE` | `PRODUCTS` |
| `BATCH_TRACKING` | `INVENTORY` |
| `EXPIRY` | `BATCH_TRACKING` (**changed from the brief**: an expiry date belongs to a batch; see 09) |
| `STOCK_TRANSFER` | `INVENTORY` **and** (`MULTI_WAREHOUSE` **or** `MULTI_BRANCH`) |
| `MULTI_WAREHOUSE` | `INVENTORY` |
| `OFFLINE_BILLING` | `MOBILE_APP` **and** `SALES` |
| `MOBILE_APP` | `PRODUCTS` |
| `FINANCE` | `SALES` **or** `PURCHASES` |
| `ADVANCED_REPORTS` | `INVENTORY` **or** `SALES` |
| Individual financial reports (P&L, income/expense) | `FINANCE`, checked **per report** |
| GST summary report | `GST`, checked **per report** |

Server-side rules (in `FeatureManagementService`):

1. **Enable X** with unmet dependencies → `422` listing what is missing. The UI offers "Enable X and its 2 requirements", which sends `autoEnableDependencies = true`. Each feature enabled this way gets its own history row with `change_source = 'cascade'`.
2. **Disable X** while other enabled features depend on it → `422` listing the dependents. The UI offers "Disable X and its dependents" (`cascadeDisable = true`).
3. **Data-aware preconditions**: `MULTI_BRANCH` cannot be disabled while the tenant has more than one active branch, and `MULTI_WAREHOUSE` likewise for warehouses. Deactivate the extras first, so no stock or invoice is stranded.
4. **Core features** cannot be disabled.
5. A cycle check runs when dependencies are edited (seeded data only in v1).
6. The whole change (switches + history + audit) is **one transaction**. It then bumps the tenant's `contextVersion` and clears the feature cache.

### 4.3 Runtime evaluation

```
IFeatureGate.IsEnabled(code)  →  TenantFeatureSet (cached per tenant, versioned)
TenantFeatureSet = { code → enabled && all dependency groups satisfied }
```

A feature counts as **effectively enabled** only if it is switched on **and** its dependencies are effectively enabled. This is computed once per cache refresh, so an inconsistent row (for example, one edited by hand in the database) still cannot unlock a feature.

### 4.4 Disabling never deletes data

Switching a feature off removes access **only**: menus, routes, APIs, and side effects such as notifications. No rows are deleted or archived. When the feature is switched back on, all historical data is visible again, subject to the user's permissions. Integration test #13 covers this.

Special cases:

- **Audit Logs off** hides the viewer screen only. **Audit recording never stops**, because it is a security control, not a product feature.
- **GST off**: new invoices are issued as *bills of supply* without tax. Past GST invoices remain viewable, printable and reportable for compliance, *read-only*.
- **Inventory off**: billing still works as a pure invoicing tool with no stock movement, stock screens are hidden, and the ledger stops growing. Whether to allow this is an **open question** (see 09).
- **Offline Billing turned off** while devices still hold unsynced invoices: invoices whose `device_created_at` is before the disable time are still accepted at sync, because they are real bills already given to customers, and they are flagged. Later ones are rejected as conflicts for review.

### 4.5 Plans and defaults

- `feature_plans` + `plan_features` define packages (e.g. *Basic*, *Standard*, *Complete*). One plan is `is_default`, and it is applied to new tenants.
- When a tenant is created, the plan is **copied** into `tenant_features`. Later edits to a plan do **not** silently change existing tenants. "Apply plan to tenant" is an explicit action that writes history rows with `change_source = 'plan'`.
- `tenant_features.config` (jsonb) holds tenant-specific limits, e.g. `{"maxBranches": 3, "maxUsers": 10, "maxDevices": 2}`, enforced by the owning module.
- Subscription billing (payments, invoices for the SaaS itself) is **out of scope**. Plans give it a place to attach later.

### 4.6 Super Admin screens

`/platform/tenants` → tenant list (status, plan, users, last activity, storage) → tenant detail with tabs **Profile · Features · Usage · Audit**.
The **Features** tab is grouped by module: one switch per feature, a module-level switch, and dependency hints ("Requires Inventory"). Each change asks for remarks. A change-history timeline sits beside the switches. *Settings → Default plan & features* edits the default plan.

### 4.7 Separation of concerns (summary)

| | Feature Management | RBAC |
|---|---|---|
| Question answered | *Can this business use the module?* | *Can this person do this action?* |
| Controlled by | Super Admin only | Tenant Admin (within what the feature set allows) |
| Stored in | `platform.tenant_features` | `identity.roles / role_permissions / user_permissions` |
| Enforced by | `IFeatureGate` (endpoint filter + handlers) | `IPermissionService` (endpoint filter + handlers) |
| Tenant Admin can override? | **No.** A Tenant Admin calling a platform endpoint gets 403, which test #3 covers. | Yes, for their own staff |
