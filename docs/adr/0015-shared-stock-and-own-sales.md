# ADR 0015: Shared stock for all users, and "Everyone / Only mine" sales

**Status:** Accepted (2026-12-27)

## Context

A Billing Operator with no branch ticked saw no stock, while the Owner of the same business saw all of it. Until now,
only Owners and Managers worked in every branch. Everybody else saw only the branches assigned to them, and a user with
no branch saw nothing.

The user asked for two things:

1. A permission that makes the same stock apply to all users, with each user's own branches used when it is off. It
   should be **on by default**.
2. Individual and overall reports. Asked how, the user chose **Mine / Everyone**. Everyone is for Owner, Manager and
   Accountant. Everybody else sees only their own sales. The user also chose a **per-user permission** rather than a
   business switch, so the Owner can take it away from one person.

## Decision

**Two new permissions.** Neither is tied to a feature, so feature switches never remove them.

| Permission | Default roles | Effect |
|---|---|---|
| `inventory.all_branches` | all six tenant roles | Work with the stock of every active branch and warehouse. |
| `reports.all_users` | Owner, Manager, Accountant | Count everybody's sales in reports and on the dashboard. |

**Shared stock.**
- `WarehouseAccess` (every stock, billing, report, export and phone-sync query) and `/me/context` give every branch to
  Owners and Managers (as before), and to users who hold `inventory.all_branches`. Others keep the old rule: only their
  assigned branches.
- Branch notifications (low stock, new bill, and so on) also reach users with the permission. Messages meant only for
  owners and managers (`AllBranchesOnly`) still go by role.
- To keep one person to their branch, the Owner sets the permission to **Deny** on that user and ticks the branch.

**Mine or everyone.**
- New report filter `who` (`mine` or `all`). It is declared by the daily, weekly, monthly and yearly sales reports, and
  by the product-wise sales, payment collection, customer outstanding and GST summary reports. The dashboard and its
  PDF take `?who=` too.
- "Everyone" needs `reports.all_users` **and** `sales.view`. Without both, the server counts only the user's own bills
  (`sales_invoices.created_by`) and receipts (`sales_payments.created_by`), whatever the request asks for. It never
  answers with an error or with other people's figures. An unknown value is a `400` field error.
- Results say which was used (`ReportResult.who`, `DashboardView.who`). "Only mine" adds the note *Only the bills and
  receipts you made yourself.*, which also prints and exports. The catalogue and the dashboard return `canSeeEveryone`,
  so the screens show the switch only to users who may use it. Other users see *Your own sales only*.
- Stock reports, fast, slow and dead stock, and the customer ledger are not per person.
- Sales reports used to need `sales.view`. Now they need `sales.view` **or** `sales.invoice.create`
  (`ReportDefinition.AnyPermissions`, checked by the report service). This lets Staff, who make bills but cannot list
  them, see their own sales. The dashboard's sales cards follow the same rule.
- Billing Operator and Staff now get `reports.view` by default.
- The notifications about other people's bills and money (new bill, cancelled bill, payment received, daily summary) now
  need `reports.all_users` instead of `reports.view`. This keeps them for the same people as before, and away from
  cashiers who now have `reports.view`.

**Existing businesses.** At start-up, `CatalogSynchronizer` grants new permissions to each business's system roles
whose defaults include them (as before). A new `SystemRoles.LaterDefaults` list also grants older permissions that
became defaults together with a new one: `reports.view` to Billing Operator and Staff, when `reports.all_users` first
appears. This runs once, because a permission is "new" only on the first start that sees it. Roles the Owner made
themselves are never changed.

## Consequences

- After the update, every user of an existing business sees all of its stock, unless the Owner denies the permission.
  This was the request. Tenant isolation is unchanged: every query still goes through the tenant filters and
  row-level security.
- A Billing Operator's dashboard used to count everybody's sales. It now counts only their own.
- Billing Operator and Staff now also get low-stock and out-of-stock alerts. Those alerts need `inventory.view` and
  `reports.view`, which these roles now hold.
- Tests: `ReportsTests.Sales_reports_and_the_dashboard_show_everyone_or_only_my_own_bills`. The inventory, notification
  and report tests now deny `inventory.all_branches` where they test branch limits. There are web tests for both
  switches.
