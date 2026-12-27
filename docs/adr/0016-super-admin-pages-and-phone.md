# ADR 0016: Super Admin dashboard, usage, plans, system page, and the Super Admin on the phone

**Status:** Accepted (2026-12-27). Replaces the rule in ADR 0012 that Super Admins are refused on the phone.

## Context

The app is used by the app owner (Super Admin) and by the businesses (tenants). Until now the Super Admin had the
business list, status changes, feature switches, applying a plan, resetting a business user's password and the
platform audit. All of it was on the web only. The user asked for every owner function, and for the owner on the
phone app too. The design (docs/design/06 §Platform) already listed a dashboard, a Usage tab, plans, the feature
catalogue and a system page.

## Decision

**New platform endpoints** (all under `/api/v1/platform`, system scope, Super Admin permissions only):

| Endpoint | Permission | What it gives |
|---|---|---|
| `GET /dashboard` | `platform.tenants.view` | Businesses by status, new in 30 days, business users (active, signed in today / 7 days), businesses per plan, the 10 waiting for approval, the 5 newest. |
| `GET /tenants/{id}/usage` | `platform.tenants.view` | Counts only: users, branches, warehouses, products, customers, posted bills (all / 30 days), phones, files and bytes, effective features, last sign-in, last audited activity. |
| `GET /system` | `platform.tenants.view` | App version, environment, start time, database answer/version/size, e-mail and WhatsApp messages waiting or failed in 7 days (all businesses), file count and bytes, whether the platform mailbox is set up. |
| `POST /plans`, `PUT /plans/{code}` | `platform.plans.manage` | Create or edit a plan. Core features are always added; every feature's requirements must be in the plan (`422 missing_dependencies`); one plan is always the default. Audited as `plan.created` / `plan.updated`. |

- **Metadata only (Q8).** Usage reads a business's own tables only inside `BeginTenantScope(tenantId)` and returns
  counts, never rows. The system page adds up message and file rows of every business with `IgnoreQueryFilters()`
  (platform role, BYPASSRLS), as the outbox workers already do, and returns totals only.
- **Editing a plan does not change businesses on it.** Applying the plan to a business stays an explicit, audited
  step on its Features tab, so no business loses a feature silently.
- **Backups** are not part of this change: there is no backup job yet (docs/design/07, deployment phase). The system
  page shows only what the server can check today.

**Web.** New menu items: Dashboard (`/platform`, now the Super Admin's home), Plans (with create/edit), Features
(read-only catalogue), System. A Usage tab on each business. The Businesses list takes `?status=` from the URL so the
dashboard figures link to it. The shared `withFeature` / `withoutFeature` helpers keep a plan's ticks whole (ticking adds
the first feature of each unmet group; unticking removes what then misses a group); the server checks again.

**Phone.** A Super Admin may sign in on the phone, with the authenticator code when two-factor is on. (At first this
needed two-factor set up on the website; ADR 0017 made two-factor optional for the Super Admin, at the owner's request.)
- The session is as short as a web session (7 days sliding, 30 days absolute), not the 30/90 days of a business phone.
- The access is never saved on the phone: no PIN, no offline opening, no sync.
- Screens: Home (platform dashboard), Businesses (search, status filter), one business (status changes with reason,
  usage, contact), its Features (switches with the same dependency questions as the web, apply a plan), its Users (set a
  temporary password), New business (with an optional logo from the camera or gallery), Plans with New plan / Edit plan
  (same rules as the web), and System. Editing a business profile or logo later, and the audit log, stay on the website.
- The per-request mobile check (`mobile.use`) applies only to business tokens; platform tokens on the phone are checked
  by the platform permissions like on the web.

## Consequences

- Integration tests: `PlatformTests` (dashboard, usage isolation, plan rules, system page, 403 for business users) and
  `MobileAccessTests` now expects the Super Admin to sign in on the phone with the code and a short session.
- A business user can never reach these endpoints, whatever their permissions (platform-only route group).
