# 07 · Development Roadmap and Dependencies

Status: **Draft for review** · Covers item 13 of the First Task.

Rule from the brief: **one phase at a time.** Each phase ends with working backend + web UI + tests + docs, and the next phase starts only after you accept it.

## 1. Phase dependency graph

```mermaid
flowchart LR
  P0[0 Tooling & repo] --> P1[1 Foundation]
  P1 --> P2[2 Products]
  P2 --> P3[3 Inventory]
  P3 --> P4[4 Purchases]
  P3 --> P5[5 Sales & Billing]
  P4 --> P6[6 Finance]
  P5 --> P6
  P5 --> P7[7 Reports & Notifications]
  P6 --> P7
  P3 --> P8[8 Multi-branch & Transfers]
  P5 --> P9[9 Mobile & Offline]
  P8 -.optional.-> P9
  P7 --> P10[10 Production readiness]
  P9 --> P10
```

Phases 4 and 5 both need only Phase 3, so their order can be swapped. **I recommend doing 5 (Sales) before 4 (Purchases)**: a shop gets value from billing on day one, and opening stock can be entered by adjustment until purchases exist.

## 2. Phases, deliverables and exit criteria

| Phase | Deliverables | Exit criteria (all must pass) |
|---|---|---|
| **0 · Tooling** | Git repo + `.gitignore`, monorepo skeleton (backend sln, web Vite app, mobile Expo app, packages/shared), Docker Compose with PostgreSQL, CI (GitHub Actions: build, test, lint, license check), `.editorconfig`, Directory.Packages.props, ADR template | `docker compose up` gives a running API with `/health` and an empty web shell; CI is green |
| **1 · Foundation** | Clean Architecture projects + architecture tests · DbContext, tenant query filters, composite FKs, RLS migration, audit interceptor · Identity: login, refresh rotation, logout, sessions, login history, lockout, password reset (admin + optional SMTP), Super Admin TOTP · Tenancy: tenant registration and Super Admin tenant CRUD/suspend · Feature Management: catalogue seed, plans, tenant switches, dependencies, history, `IFeatureGate`, endpoint filters · RBAC: roles, permissions seed, overrides, `/me/context` · Web: login, app shell, sidebar gating, Super Admin tenant list and **Feature Management screen**, user management, business settings, audit viewer | Critical tests **#1, #2, #3, #10, #13** pass · OpenAPI generated · seed creates Super Admin from env secrets |
| **2 · Products** | Categories (2-level), units + conversions, products (all fields in the brief), barcodes, product image upload, supplier mapping placeholder (needs suppliers: done in Phase 4), barcode/QR label print, import from CSV | Product CRUD, archive, search under 150 ms on 50k products · validation tests |
| **3 · Inventory** | Stock posting service, ledger, balances, opening stock, stock in/out, adjustments (damage, expiry, correction), physical count, stock card, low/out-of-stock detection, reconciliation job, batches + expiry (feature-gated) | Concurrency test **#9** · ledger = balance invariant tests · negative-stock rule tests |
| **4 · Purchases** | Suppliers + ledger, POs, GRN (partial), purchase bills, quick purchase, supplier payments + allocation, cancellations, purchase returns/debit notes | Test **#5** · GRN-cancel guard · payable balance tests |
| **5 · Sales & Billing** | Customers + ledger, POS billing screen (keyboard flow), GST engine (shared C#/TS + test vectors), invoices, multi-payment, partial/credit/advance, collection, quotations/proforma, sales orders + reservations, returns, credit notes, cancellation, A4/thermal print, PDF | Tests **#4, #6, #7, #11, #12** · GST vectors pass in both languages · billing UI test |
| **6 · Finance** | Money accounts, payment methods admin, cash sessions (open/close, variance), expenses (+ receipt upload), income, receivables/payables views, P&L summary | Cash closing math tests · P&L reconciles to invoice COGS |
| **7 · Reports & Notifications** | Dashboard; the 20 reports in the brief with filters, paging, export (Excel/CSV/PDF), print; notification bell, history, preferences, daily summary job, expiry job | Every report respects tenant + branch + permission (parameterised test over all report codes) |
| **8 · Multi-branch** | Branch/warehouse admin, user–branch assignment, branch switcher, branch-wise numbering and reports, stock transfers (dispatch/receive/short-receipt) | Transfer in-transit tests · branch-scope authorization tests |
| **9 · Mobile & Offline** | Expo app (auth, PIN, billing, products, customers, payments, stock check), SQLite cache, outbox, pull/push sync, device registry, conflict screen on web, Bluetooth printer spike | Test **#8** + offline/sync/duplicate/conflict suites · Android build; iOS build needs Apple account |
| **10 · Production** | Security review (OWASP ASVS L2 checklist), load test (k6, AGPL, used as a tool only), backup/restore automation + verification, Docker production compose with Caddy TLS, monitoring, all manuals (install, deploy, backup, user manual), dependency/licence inventory | Restore drill succeeds from last night's backup · load target met (see 09) |

The **supplier mapping** product field is built in Phase 4, because it needs suppliers. Phase 2 has the UI slot.

## 3. Design notes for later phases (so earlier phases don't block them)

### 3.1 Finance and profit (Phase 6)

```
Net sales            = Σ invoice taxable_amount (posted)  − Σ credit note taxable_amount
COGS                 = Σ invoice item base_qty × unit_cost − Σ returned qty × original unit_cost
Gross profit         = Net sales − COGS
Inventory losses     = Σ cost of damage + expiry_writeoff + negative count variances
Operating expenses   = Σ expenses (excl. recoverable GST)
Other income         = Σ income_transactions
Net profit (estimate)= Gross profit − Inventory losses − Operating expenses + Other income
```

GST collected is a **liability**, not income, and is excluded throughout. Freight on purchases is part of landed cost, so it reaches COGS automatically. This is a *management* P&L, not a statutory financial statement (no depreciation or accruals). The report says so.

### 3.2 Reports (Phase 7)

Reports are read-only query objects in the Reports module, using SQL (via EF raw SQL or Dapper, MIT) over indexed ledgers. Each report declares `requiredFeatures[]` and `requiredPermission`, so access rules are data that tests can enumerate. Exports are streamed: CSV through CsvHelper, Excel through ClosedXML, PDF through MigraDoc. Large exports (over 10k rows) run as a background job and appear as a download notification.

Fast/slow/dead stock: velocity = units sold per day over a chosen window. Dead stock = stock on hand with no `sale` movement in N days (default 90).

### 3.3 Notifications (Phase 7)

Created inside the business transaction, one row per recipient. Recipients are resolved from roles that hold the relevant permission, filtered by branch. A `dedupe_key` stops repeated low-stock alerts until the alert is read or the stock recovers. Tenant preferences (`tenant_settings.notifications`) can switch each type on or off per role. The web client polls the unread count every 30 s (TanStack Query). SignalR (MIT) push can come later. Email/SMS/WhatsApp are adapter interfaces, **off by default**.

### 3.4 Backup and recovery (Phase 10)

| Item | Design |
|---|---|
| Automated backup | Nightly `pg_dump -Fc` from a backup container, compressed and encrypted (age, BSD-3), kept locally plus one offsite copy (any S3-compatible or SFTP target the owner chooses) |
| Point-in-time recovery | Optional: pgBackRest (MIT) with WAL archiving, for an RPO of minutes |
| Retention | Configurable: default 7 daily, 4 weekly, 12 monthly |
| Verification | Weekly job restores the latest dump into a scratch database, runs row-count and checksum queries on key tables plus the stock ledger = balance invariant, and records the result on the Super Admin system page and in a notification |
| Manual backup | Super Admin "Back up now" button (triggers the same script) |
| Restore | Documented runbook (`docs/manuals/backup-recovery.md`): full restore, PITR, and **single-tenant recovery** (restore to a scratch DB, then export/import that tenant's rows with a provided script, because a dump cannot restore one tenant directly) |
| Tenant data export | Tenant Admin (Settings → Backup) or Super Admin: background job writes a ZIP of CSV + JSON for every tenant-owned table, downloadable for 24 h |
