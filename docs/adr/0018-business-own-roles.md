# ADR 0018: A business's own roles

**Status:** Accepted (2026-12-28).

## Context

Every business had the same six built-in roles (Owner, Manager, Inventory Manager, Billing Operator, Accountant,
Staff). Anything else needed per-user permission exceptions, one user at a time. The user asked that the business
owner can make roles and choose, for each, the "departments" from the features the business has.

## Decision

- A business's own role is a row in `identity.roles` with `IsSystem = false`, its own `TenantId`, a code
  `CUSTOM_` + 10 hex characters, a name and an optional description (new column, 300 characters). Its permissions are
  rows in `identity.role_permissions`, as for built-in roles, so the permission resolver and its cache need no change.
- Endpoints, all `users.manage` and always on (not a feature): `POST /api/v1/roles`, `PUT /api/v1/roles/{code}`,
  `DELETE /api/v1/roles/{code}`. `GET /roles` now gives each role's `userCount`; `GET /permissions` gives each
  permission's `department` (its feature's module: Catalog, Inventory, Sales, Purchasing, Tax, Finance, Organisation,
  Reports, System, Mobile; or General for permissions of no feature) and `isView` (the code ends in `.view`).
- **Departments** are these modules. The web role editor offers per department No access, View only (its `.view`
  permissions) or Full access, and single permissions under "Choose exactly". This is only a way of choosing: the
  server stores and checks permissions.
- **Rules, on the server:**
  - Names are 2–100 characters and unique (any case) among the business's roles that are not deleted, and may not be
    a built-in role's name.
  - Only known, non-platform permissions; at least one of a feature that is on.
  - Nobody grants more than they hold (`RoleAssignmentRules.CanGrantAll`), on create, on edit, and when giving the
    role to a user. Giving any role to a user is now checked against what that business's copy of the role gives
    today, not against the built-in definition.
  - A permission of a feature that is off cannot be added. One the role already has is kept on save, though the page
    does not show it: turning a feature off never loses settings (master prompt rule 23).
  - Built-in roles cannot be changed or deleted (`422 system_role`); the web offers **Copy** instead.
  - A role that a user has cannot be deleted (`409 role_in_use`). Delete sets `ArchivedAt`: the row stays, so audit
    entries and history keep naming it. Archived roles are not listed or assignable, and their name is free again.
- Changing a role bumps the business's context version, so everyone with the role gets the change on their next
  request. Create, change and delete are audited (`role.created`, `role.updated`, `role.deleted`, with old and new
  permissions).
- Tenant isolation: every query is by the signed-in business's tenant id from the token, never from the request.
  Another business's role code is "not found".
- Migration `CustomRoles` adds `description` and `archived_at` and grants DELETE on `identity.role_permissions` to
  the application's database user (needed to take a permission out of a role).

## Consequences

- The phone app shows a user's roles but does not yet make roles; that is on the web only for now.
- A business can end up with many similar roles. The list shows how many users have each, so unused ones are easy to
  find and delete.
