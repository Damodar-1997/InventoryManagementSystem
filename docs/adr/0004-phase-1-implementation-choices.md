# ADR 0004: Phase 1 (tenancy, auth, features, permissions): where the build differs from the design

- **Status:** Accepted
- **Date:** 2026-12-26
- **Phase:** 1

## Context

The design documents (docs/design/02 and 03) describe the tenancy, identity, feature and permission model. Building it
turned up details the design left open, and a few places where a different choice was simpler or safer. This records
them, so the design is not read as describing something the code does not do.

## Decision

**Data model**

- `identity.permissions.feature_id` is nullable: core permissions (users, settings, dashboard) belong to no feature and
  are always available.
- `org.tenants.context_version` is incremented whenever a business's features change, and a user's own context version
  changes with their roles, overrides or branches. Every response carries `X-Context-Version`; the apps reload their
  menus when it rises. This replaces polling.
- `identity.refresh_tokens` stores `session_expires_at` (the absolute end of the sign-in session, which rotation does
  not extend) and uses `xmin` for optimistic concurrency, so two parallel refreshes cannot both succeed.
- The composite foreign key of `identity.user_branches` to `(tenant_id, branch_id)` is created in SQL in the migration,
  because the ASP.NET Identity user table does not map an alternate key EF can target.

**Enforcement**

- Feature and permission gates are endpoint metadata (`RequireFeature`, `RequirePermission`, `AlwaysOn`,
  `ForAnyAuthenticatedUser`, `PlatformOnly`) checked by one middleware, not ASP.NET authorization policies per
  permission. A test fails the build if an endpoint declares neither a feature nor a permission.
- Denied requests are not written to the audit log as `access_denied` rows. The request log records them; audit rows
  stay for changes to data.
- Account (identity) tables get EF query filters by tenant as well as row-level security.
- Effective permissions and feature sets are cached in memory per process, invalidated by the context versions. This is
  correct for one API instance only; running several needs a shared cache (Valkey, see docs/design/08) or
  short-lived entries. Noted as a scale-out task.

**Deferred**

- Self-registration creates a business in `pending` status; there is no approval screen beyond the Super Admin's
  status change yet.
- The business logo upload waits for the file storage added in Phase 2.
- Seed data per business (roles, default units) runs through `ITenantProvisioningStep` implementations inside the
  tenant-creation transaction, instead of database triggers.
- ASP.NET data-protection keys are not persisted. A restart invalidates two-factor setup in progress and similar
  short-lived tokens. Persist them (to the database or a mounted volume) before production.
- Two-factor setup shows the secret key to type into an authenticator app; no QR code is drawn yet.

## Consequences

- The model is simpler to test: the gates are data on endpoints, and every rule has an integration test against real
  PostgreSQL with row-level security on.
- Before running more than one API instance: a shared cache, persisted data-protection keys, and a distributed rate
  limiter. These belong with the rest of Phase 10 (Production).
