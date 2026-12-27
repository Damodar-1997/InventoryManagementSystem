# Permissions and features

How access is decided, and every permission the API knows. The source of truth is the code:
`backend/src/Inventory.Domain/Authorization/PermissionCatalog.cs` (permissions), `SystemRoles.cs` (roles) and
`backend/src/Inventory.Domain/Features/FeatureCatalog.cs` (features). The API syncs them into the database at start-up.

## How a request is checked

1. **Signed in.** A valid access token; its `tid` claim is the business (tenant). The browser never sends a tenant id.
2. **Feature on for the business.** Each endpoint declares its feature (`RequireFeature`), or that it is always on.
   A feature switched off answers `403 feature_disabled`, whatever the user's role. Switching a feature off never
   deletes its data; switching it back on brings everything back.
3. **Permission held by the user.** Each endpoint declares a permission (`RequirePermission`). A user's effective
   permissions are their roles' permissions, plus grants, minus denials set on the user, **limited to the features
   that are on**. Missing: `403 permission_denied`.
4. **Rules inside the operation.** Some fields need more than the endpoint's permission (see *Products* below), and every
   query is filtered to the business by the database itself (row-level security), so another business's records are
   simply not found (`404`).

Features (what the business pays for) and permissions (what a person may do) are separate: a Super Admin manages
features per business; the business owner manages roles and per-user overrides. An owner cannot grant a permission they
do not hold themselves, or one whose feature is off (`403 exceeds_own_permissions`).

The web and mobile apps hide what a user cannot use, but that is only for convenience: the API checks every request.

## Roles

| Role | For |
|---|---|
| Owner (Tenant Admin) | Everything in the business, including users, settings and the audit log. |
| Manager | Daily operations; not users, settings, GST settings, branches or the audit log. |
| Inventory Manager | Products, stock, transfers and purchase receiving. |
| Billing Operator | Billing counter: invoices, payments, cash drawer, label printing. |
| Accountant | Payments, expenses, receivables, payables, financial and GST reports. |
| Staff | Basic billing and product lookup. |
| Super Admin (platform) | Businesses, plans and feature switches. Cannot open a business's data. |

## Products (Phase 2)

| Permission | Owner | Manager | Inventory Manager | Billing Operator | Accountant | Staff |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| `products.view` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `products.manage` | ✓ | ✓ | ✓ | | | |
| `products.import` | ✓ | ✓ | ✓ | | | |
| `products.cost.view` | ✓ | ✓ | ✓ | | | |
| `products.export` (product list to Excel) | ✓ | ✓ | ✓ | | | |
| `categories.manage` | ✓ | ✓ | ✓ | | | |
| `units.manage` | ✓ | ✓ | ✓ | | | |
| `barcodes.manage` (BARCODE feature) | ✓ | ✓ | ✓ | | | |
| `labels.print` (BARCODE feature) | ✓ | ✓ | ✓ | ✓ | | |

Field-level rules, enforced by the API:

- **Purchase price** is returned as `null` to users without `products.cost.view`. Sending a different purchase price
  without it is refused (`403`); leaving it out keeps the stored value.
- **Barcodes** can be changed only with the BARCODE feature on and `barcodes.manage`; leaving them out of a save keeps
  them. Existing barcodes stay stored if the feature is switched off.
- **Batch tracking** needs the BATCH_TRACKING feature and **expiry tracking** the EXPIRY feature, for products switched
  to them. Products already using them keep their setting if the feature is later switched off.
- The CSV import follows the same rules: a file with a `purchase_price` or `barcode` value needs the same permissions.

## Inventory (Phase 3)

| Permission | Owner | Manager | Inventory Manager | Billing Operator | Accountant | Staff |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| `inventory.view` | ✓ | ✓ | ✓ | ✓ | | ✓ |
| `inventory.all_branches` (stock of every branch, see Warehouses below) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `inventory.ledger.view` (ledger, stock card, reconciliation) | ✓ | ✓ | ✓ | | | |
| `inventory.export` (stock list to Excel) | ✓ | ✓ | ✓ | | | |
| `inventory.opening_stock` | ✓ | ✓ | ✓ | | | |
| `inventory.stock_in` | ✓ | ✓ | ✓ | | | |
| `inventory.stock_out` | ✓ | ✓ | ✓ | | | |
| `inventory.adjust` (damage, expiry, correction) | ✓ | ✓ | ✓ | | | |
| `inventory.count` | ✓ | ✓ | ✓ | | | |
| `inventory.batch.manage` (BATCH_TRACKING feature) | ✓ | ✓ | ✓ | | | |
| `inventory.expiry.view` (EXPIRY feature) | ✓ | ✓ | ✓ | | | |
| `settings.manage` (allow stock below zero) | ✓ | | | | | |

Rules enforced by the API:

- Every inventory endpoint needs the INVENTORY feature. Switching it off hides the module; no stock data is deleted.
- **Warehouses.** Owners and Managers see every branch. So does everyone who holds `inventory.all_branches`, which
  every role has by default: all users share the same stock. With that permission set to Deny for a user (Permissions
  tab), the user sees only the warehouses of the branches they are assigned to; a user with no branch then sees no
  stock. Asking for a warehouse the user may not use answers `404`. The same rule decides which branches' stock alerts
  reach the user. (ADR 0015)
- **Adjustment type.** Creating or cancelling a document needs the permission of its type (table above), checked on the
  server for each request.
- **Costs.** Average cost, unit cost and stock value are `null` without `products.cost.view`. A cost sent without it is
  refused (`403`).
- **Batches and expiry.** Batch-tracked products need a batch on every line while BATCH_TRACKING is on; a new batch
  needs its expiry date when the product tracks expiry and EXPIRY is on.
- Once stock is recorded, a product's **base unit** cannot change, and its **tracking mode** cannot change while it has
  stock.

## Sales and billing (Phase 5, part A)

| Permission | Owner | Manager | Inventory Manager | Billing Operator | Accountant | Staff |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| `customers.view` (CUSTOMERS feature) | ✓ | ✓ | | ✓ | ✓ | ✓ |
| `customers.manage` (CUSTOMERS feature) | ✓ | ✓ | | ✓ | | |
| `customers.credit_limit.manage` (CUSTOMERS feature) | ✓ | ✓ | | | | |
| `sales.view` (invoices and payments lists) | ✓ | ✓ | | ✓ | ✓ | |
| `sales.invoice.create` (billing counter) | ✓ | ✓ | | ✓ | | ✓ |
| `sales.invoice.reprint` | ✓ | ✓ | | ✓ | | |
| `sales.invoice.cancel` | ✓ | ✓ | | | | |
| `sales.price.override` | ✓ | ✓ | | | | |
| `sales.discount.above_limit` | ✓ | ✓ | | | | |
| `sales.payment.collect` (CUSTOMERS feature too) | ✓ | ✓ | | ✓ | ✓ | |
| `settings.manage` (billing settings) | ✓ | | | | | |

Rules enforced by the API:

- Every sales endpoint needs the SALES feature, and every customer endpoint the CUSTOMERS feature. Switching either
  off hides it; no invoice, payment or customer is deleted. Billing a named customer, and collecting a payment later,
  need CUSTOMERS on; walk-in bills need only SALES.
- **Prices.** Without `sales.price.override` the price is the product's price for the unit, unless the business allows
  every cashier to change prices (billing settings). No one can sell below the minimum price or above the MRP.
- **Discounts.** A line or bill discount above the business's limit (10% unless changed) needs
  `sales.discount.above_limit`.
- **Credit.** A walk-in bill must be paid in full. A customer's bill may be left partly unpaid only if the customer
  has a credit limit and the new balance stays within it (`422 credit_not_allowed` / `credit_limit_exceeded`).
  Changing a credit limit needs `customers.credit_limit.manage`.
- **Warehouses.** As for inventory: a user bills from every warehouse with `inventory.all_branches`, else only from
  the warehouses of their assigned branches.
- **Batches.** Without a chosen batch, a bill line takes stock from unexpired batches, earliest expiry first, across
  several batches if needed, then from stock held without a batch. Expired batches are never sold.
- **Cancelling.** Only in the month of the invoice, and only before any return against it. The stock comes back at the
  original cost; money received becomes the customer's credit, or is paid back (a walk-in is always paid back).
  Invoices are never edited or deleted: the database refuses it for every role.
- **Reprinting** goes through its own endpoint, needs `sales.invoice.reprint` and is written to the audit log.
- **Retries.** Every bill and receipt carries a request id from the app. Sending it again returns the first result
  (`200`) instead of a second bill.

## Reports and dashboard (Phase 7, part A)

- **Dashboard.** Anyone with `dashboard.view` sees the dashboard, but each card needs its module: sales figures need
  SALES and `sales.view` (or `sales.invoice.create`, for the user's own sales), stock figures INVENTORY and
  `inventory.view`, customer dues also CUSTOMERS and `customers.view`; stock value and gross profit also need
  `products.cost.view`.
- **Mine or everyone (ADR 0015).** Sales figures on the dashboard and in the sales, payment, customer outstanding and GST
  reports count everybody's bills only for users with `reports.all_users` and `sales.view` (Owner, Manager and
  Accountant by default). They can switch to **Only mine** (`who=mine`). Everybody else always gets only the bills and
  receipts they made themselves, whatever they ask for. Stock reports and the customer ledger are not per person.
  Notifications about other people's bills and payments (new bill, cancelled bill, payment received, daily summary)
  also need `reports.all_users`.
- **Reports.** Every report needs `reports.view` plus its own features and permissions (ADR 0008): sales reports
  `sales.view` or `sales.invoice.create` (own sales only); customer reports `customers.view`; stock reports `inventory.view` (stock movement also
  `inventory.ledger.view`, inventory valuation also `products.cost.view`); fast, slow and dead stock ADVANCED_REPORTS and
  `reports.advanced.view`; the GST summary GST and `reports.gst.view`. The server refuses a report the user may not
  open, whatever the screen shows.
- **Scope.** Figures cover only the warehouses and branches the user works in. Costs and profit columns appear only
  with `products.cost.view`.

## All permissions

"Feature" is the feature that must be on; *always on* means it belongs to the core of every business.

| Permission | Feature | Allows |
|---|---|---|
| `dashboard.view` | always on | See the dashboard. |
| `users.view` | always on | See users and their roles. |
| `users.manage` | always on | Create users, assign roles and permissions, reset staff passwords, end sessions. |
| `settings.view` | always on | See business settings. |
| `settings.manage` | always on | Change business profile and settings. |
| `org.view` | always on | See branches and warehouses. |
| `org.manage` | always on | Create and change branches and warehouses. |
| `reports.view` | always on | Open the basic reports allowed by enabled features. |
| `reports.all_users` | always on | See the sales of all users in reports and on the dashboard. Without it, only the user's own sales. |
| `inventory.all_branches` | always on | See and sell the stock of every branch and warehouse. Without it, only the branches given to the user. |
| `products.view` | PRODUCTS | See products, categories and units. |
| `products.manage` | PRODUCTS | Create, edit and archive products. |
| `products.import` | PRODUCTS | Import products from CSV. |
| `products.cost.view` | PRODUCTS | See purchase cost and margins. |
| `products.export` | PRODUCTS | Export the product list to Excel. |
| `categories.manage` | PRODUCTS | Manage categories. |
| `units.manage` | PRODUCTS | Manage units and conversions. |
| `barcodes.manage` | BARCODE | Assign and edit barcodes. |
| `labels.print` | BARCODE | Print barcode and QR labels. |
| `inventory.view` | INVENTORY | See stock levels. |
| `inventory.ledger.view` | INVENTORY | See the stock ledger and stock card. |
| `inventory.export` | INVENTORY | Export the stock list to Excel. |
| `inventory.opening_stock` | INVENTORY | Enter opening stock. |
| `inventory.stock_in` | INVENTORY | Record stock received outside purchases. |
| `inventory.stock_out` | INVENTORY | Record stock issued outside sales. |
| `inventory.adjust` | INVENTORY | Adjust stock for damage, expiry or correction. |
| `inventory.count` | INVENTORY | Run and post physical stock counts. |
| `inventory.batch.manage` | BATCH_TRACKING | Create and edit batches. |
| `inventory.expiry.view` | EXPIRY | See expiry dates and near-expiry stock. |
| `inventory.transfer` | STOCK_TRANSFER | Create and dispatch stock transfers. |
| `inventory.transfer.receive` | STOCK_TRANSFER | Receive stock transfers. |
| `suppliers.view` | SUPPLIERS | See suppliers and their ledger. |
| `suppliers.manage` | SUPPLIERS | Create and edit suppliers. |
| `purchases.view` | PURCHASES | See purchase documents. |
| `purchases.order.create` | PURCHASES | Create purchase orders. |
| `purchases.order.approve` | PURCHASES | Approve purchase orders. |
| `purchases.receipt.create` | PURCHASES | Record goods receipts. |
| `purchases.bill.create` | PURCHASES | Record supplier bills. |
| `purchases.cancel` | PURCHASES | Cancel purchase documents. |
| `purchases.return.create` | PURCHASES | Create purchase returns and debit notes. |
| `purchases.payment.create` | PURCHASES | Record supplier payments. |
| `customers.view` | CUSTOMERS | See customers and their ledger. |
| `customers.manage` | CUSTOMERS | Create and edit customers. |
| `customers.credit_limit.manage` | CUSTOMERS | Change customer credit limits. |
| `sales.view` | SALES | See invoices, orders and returns. |
| `sales.invoice.create` | SALES | Create sales invoices (billing). |
| `sales.invoice.cancel` | SALES | Cancel sales invoices. |
| `sales.invoice.reprint` | SALES | Reprint invoices. |
| `sales.price.override` | SALES | Change the selling price while billing. |
| `sales.discount.above_limit` | SALES | Give a discount above the configured limit. |
| `sales.payment.collect` | SALES | Collect customer payments. |
| `sales.return.create` | SALES | Accept sales returns. |
| `sales.credit_note.create` | SALES | Issue credit notes. |
| `sales.quotation.manage` | SALES | Create quotations and proforma invoices. |
| `sales.order.manage` | SALES | Create and manage sales orders. |
| `gst.settings.manage` | GST | Change GST settings and tax rates. |
| `reports.gst.view` | GST | See GST reports. |
| `finance.view` | FINANCE | See accounts and money movements. |
| `finance.accounts.manage` | FINANCE | Manage cash and bank accounts. |
| `finance.payment_methods.manage` | FINANCE | Manage payment methods. |
| `finance.cash.open` | FINANCE | Open a cash session. |
| `finance.cash.close` | FINANCE | Close a cash session. |
| `finance.receivables.view` | FINANCE | See customer receivables. |
| `finance.payables.view` | FINANCE | See supplier payables. |
| `reports.financial.view` | FINANCE | See profit and loss and financial reports. |
| `finance.expense.view` | EXPENSES | See expenses. |
| `finance.expense.manage` | EXPENSES | Record and edit expenses. |
| `finance.income.manage` | EXPENSES | Record other income. |
| `reports.advanced.view` | ADVANCED_REPORTS | See advanced reports. |
| `reports.export` | ADVANCED_REPORTS | Export reports to Excel, Word or PDF. |
| `notifications.view` | NOTIFICATIONS | See notifications. |
| `notifications.settings.manage` | NOTIFICATIONS | Change notification settings. |
| `audit.view` | AUDIT_LOGS | See the audit log. |
| `mobile.use` | MOBILE_APP | Sign in to the mobile app. |
| `devices.manage` | MOBILE_APP | Register and revoke mobile devices. |
| `sales.offline.create` | OFFLINE_BILLING | Bill offline on the mobile app. |
| `sync.conflicts.resolve` | OFFLINE_BILLING | Resolve offline sync conflicts. |
| `platform.tenants.view` | platform | See all tenants. |
| `platform.tenants.manage` | platform | Create, edit, suspend and deactivate tenants. |
| `platform.features.manage` | platform | Switch tenant features on or off. |
| `platform.plans.manage` | platform | Edit feature plans and the default plan. |
| `platform.users.reset_password` | platform | Reset a Tenant Admin's password. |
| `platform.audit.view` | platform | See the platform audit log. |
