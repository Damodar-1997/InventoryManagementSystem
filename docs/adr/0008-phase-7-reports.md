# ADR 0008: Phase 7 part A (reports and dashboard): one catalogue, generic results, scoped figures

- **Status:** Accepted
- **Date:** 2026-12-26
- **Phase:** 7 (part A)

## Context

Phase 7 is reports and notifications (docs/design/07-roadmap.md). The brief lists a dashboard and 20 reports. Purchases
(Phase 4) and Finance (Phase 6) are not built, so six of them have no data yet: purchases, supplier ledger, supplier
dues, income and expense, and profit and loss. This round (part A) builds the dashboard and the 16 reports the built
modules can feed, on screen and in print. Excel/CSV/PDF export and notifications come later. The exit test is "every
report respects tenant, branch and permission".

## Decision

**One catalogue.** `Inventory.Application.Reports.ReportCatalog` declares each report: code, name, group, the
features that must all be on, the permissions the user must all hold, and the filters it accepts. Three things read it:
the API maps one endpoint per report (`GET /api/v1/reports/{code}`) with those features and permissions as gates; the
report service checks them again before running; and the catalogue endpoint (`GET /api/v1/reports`) lists only the
reports the user may open. Tests walk the catalogue, so a new report cannot skip its checks.

| Group | Reports | Needs |
|---|---|---|
| Sales | Daily, weekly, monthly, yearly (financial year), product-wise, payment collection | SALES · reports.view + sales.view |
| Customers | Customer outstanding (aged), customer ledger | CUSTOMERS (+ SALES) · reports.view + customers.view (+ sales.view) |
| Stock | Stock availability, stock movement, inventory valuation, low stock | INVENTORY · reports.view + inventory.view (movement also inventory.ledger.view, valuation also products.cost.view) |
| Product performance | Fast-moving, slow-moving, dead stock | ADVANCED_REPORTS + SALES + INVENTORY · reports.view + reports.advanced.view + inventory.view |
| Tax | GST summary (by rate, B2B and B2C) | GST + SALES · reports.view + reports.gst.view |

**Generic results.** Every report returns the same shape: typed columns (text, date, number, quantity, money,
percent, with an optional link to the product, customer or bill), one page of rows, totals over all rows, headline
figures and notes that say how the figures are made. The web has one report screen that renders any of them and prints
them on A4 landscape. Export can later write the same shape to Excel, CSV and PDF without new queries.

**Scoped figures.** Reports read through the same `InventoryDbContext` as the rest of the app, so the tenant filters and
row-level security apply. Every sales and stock figure is limited to the warehouses the user may work in
(`WarehouseAccess`, the rule billing and stock already use); payments to their branches. Costs, profit and stock value
appear only with `products.cost.view`. The customer ledger is the customer's whole account, as on the customer page.

**Figures come from the records, never recomputed.** Sales use issued bills only (cancelled bills are counted but not
summed). Profit is taxable value minus the cost stored on each bill line at the time of sale; GST is not income. Stock
movement is summed from the stock ledger, so its closing equals the balance. Velocity uses issued bill lines in the
window; dead stock is stock available with no sale in the window.

**Paging in memory.** Reports aggregate in SQL (one row per day, product or customer) and page the result in the
service, so totals always cover every row. At the sizes of a small business this is fast; a nightly stock snapshot
(docs/design/04) is the growth path if long-range stock reports slow down.

**Dashboard.** `GET /api/v1/dashboard` (dashboard.view) returns each card only when its feature and permission allow:
products, stock available, stock value, low and out of stock, today's and this month's sales, gross profit, customer
dues, a 14-day sales chart and the month's top products. The chart is drawn with plain HTML, so no chart library was
added. Purchase and supplier cards come with Phase 4.

## Consequences

- Fast, slow and dead stock need the Advanced Reports feature, which the Standard plan leaves off. Super Admin switches
  it on per business.
- A report prints the rows on screen; choose up to 1,000 rows a page before printing a long report.
- Purchase, supplier, expense and P&L reports are added to the catalogue in Phases 4 and 6.
