# 09 · Security and Scalability Assessment, Gaps, Conflicts and Open Questions

Status: **Draft for review** · Covers item 15 and the "identify missing requirements, conflicts, risks" instruction.

---

## 1. Business-rule conflicts found in the brief (with proposed resolutions)

| # | Conflict | Proposed resolution |
|---|---|---|
| C1 | **Offline billing vs "prevent negative stock".** An offline sale has already happened physically. Rejecting it at sync would make the books disagree with reality. | Tenant setting `offline_allow_negative_stock` (default **on** when Offline Billing is enabled). The invoice is applied, stock may go negative, and a stock conflict is raised for a manager. With the setting off, the invoice is held as a sync conflict for a decision. *(05 §5)* |
| C2 | **Offline invoices vs GST numbering** (unique per FY, ≤16 chars, consecutive). The server cannot hand out numbers to an offline device. | A **separate invoice series per device** (`M01/26-27/0042`). The number printed offline is final. *(05 §6)* |
| C3 | **"Expiry requires Inventory"** in the brief, but expiry dates belong to batches. | `EXPIRY` requires `BATCH_TRACKING` (which requires `INVENTORY`). |
| C4 | **Audit Logs as a switchable feature** vs "track all logins, changes…". | The switch controls the **viewer** only. Recording is always on. |
| C5 | **Disabling Multi-Branch / Multi-Warehouse** while several branches hold stock and invoices. | Blocked until the extra branches/warehouses are deactivated. Data is never moved or deleted. |
| C6 | **Invoice cancellation vs GST filing.** Once GSTR-1 is filed for the month, cancelling changes a filed return. | Cancellation allowed only within the tenant's open period (default: same calendar month). After that: credit note. |
| C7 | **Disabling Inventory while Sales stays on.** The brief's example tenants all keep Inventory, but the switch exists. | Proposed: allowed, and billing then runs without stock movement. **Needs your decision** (Q7). |
| C8 | **Super Admin "view tenant usage/audit"** vs strict tenant data isolation. | Super Admin sees **metadata only** (counts, storage, last activity, the tenant's audit trail of configuration changes), not invoices, customers or prices. A support "view as tenant" mode would be a separate, consented, audited feature (not in v1). **Needs your decision** (Q8). |
| C9 | **"Total Available Stock" dashboard card** across mixed units (kg + pieces). | Show a **count of SKUs in stock** plus stock **value**. A raw quantity sum is meaningless across units. |
| C10 | **"Proforma Invoice" listed with tax invoices.** A proforma is not a supply. | Modelled as a quotation type: no stock, ledger or GST effect. |

## 2. Missing or unclear requirements

| # | Gap | Proposed default |
|---|---|---|
| M1 | **Tax-inclusive vs exclusive pricing** (Indian retail prices are usually MRP-inclusive) | Per-product `price_includes_tax` flag, with a tenant default of *inclusive* |
| M2 | **GST scheme**: regular vs composition vs unregistered | Tenant `gst_scheme`. Composition and unregistered businesses issue *bills of supply* |
| M3 | **GSTIN per branch** (branches in different states have different GSTINs) | `branches.gstin` and `state_code`. Invoices use the branch GSTIN |
| M4 | **Inter-state branch transfers** are taxable supplies under GST | v1: transfers only within the same GSTIN. Cross-GSTIN transfers flagged as future (they need a tax invoice / delivery challan) |
| M5 | **E-invoicing (IRN/QR) and e-way bills** (mandatory above certain turnover / consignment value) | **Out of scope for v1.** Data model keeps the fields needed. Integration would use the government portal (free, but needs registration) |
| M6 | **GST cess, TCS/TDS, reverse charge** | Out of scope for v1 |
| M7 | **GST rate slabs change** (e.g. the 2025 rationalisation) | Rates are configurable data, not code or DDL. Each invoice line stores the rate it used |
| M8 | **Fiscal year** (April–March) for numbering and reports | `tenants.fiscal_year_start_month = 4`. Sequences reset each FY |
| M9 | **Time zone** for "today", cash closing, daily summary | Tenant time zone (default `Asia/Kolkata`). Storage stays UTC |
| M10 | **Credit limit enforcement**: block or warn? | Block, with a manager override permission. `credit_limit` NULL = cash only (no credit) |
| M11 | **Who registers tenants?** Self sign-up vs Super Admin only | Both. Self-registered tenants start as `pending` and need Super Admin approval (configurable to auto-approve) |
| M12 | **One person working for two businesses** | v1: one user = one tenant (separate logins). Multi-tenant membership later |
| M13 | **Staff without email/phone** | Generated usernames `name@SHOPCODE`. Password reset by the Tenant Admin |
| M14 | **Language**: Hindi, Marathi, etc.? | UI built i18n-ready (i18next) from Phase 1, English first |
| M15 | **Record retention** (GST: about 6 years) | Tenant data kept after deactivation. Purge only by an explicit procedure after the retention period |
| M16 | **Valuation method** (WAC vs FIFO) | WAC (Q5) |
| M17 | **Thermal printing method** | Browser print with 58/80 mm CSS for web, `expo-print` on mobile. Direct ESC/POS Bluetooth as a Phase 9 spike |
| M18 | **Performance targets** were not given | Proposed: billing save p95 < 300 ms and search p95 < 150 ms at 50 concurrent counters; 500 tenants × 50k products on a 4 vCPU / 8 GB server |
| M19 | **Subscription billing for the SaaS** | Out of scope. Plans exist so it can be added |
| M20 | **Data privacy** (DPDP Act 2023, India) for customer phone/email | Minimal PII, tenant-controlled export/delete of customer records (anonymise, keep invoices), privacy notice template |

## 3. Security assessment

### 3.1 Threats and controls

| Threat | Control | Verified by |
|---|---|---|
| Cross-tenant data access (IDOR) | JWT-derived tenant, EF global filters, composite FKs, RLS, 404 on foreign ids | Generated test: for **every** GET/PUT/DELETE endpoint, tenant A's id called with tenant B's token → 404 |
| Feature bypass via API | Endpoint filters + handler-level `IFeatureGate`, startup test that every endpoint declares its gates | Test #2 over all feature-gated endpoints |
| Privilege escalation | Server-side permission checks, Tenant Admin can't grant beyond own permissions or touch platform roles | Test #3, #10 |
| Credential stuffing / brute force | Lockout (5 attempts / 15 min), rate limit on `/auth/*` (10/min/IP), login history, optional TOTP (mandatory for Super Admin) | Integration tests |
| Token theft | 15-min access tokens in memory; refresh in HttpOnly cookie / SecureStore; rotation with reuse detection; revoke on password change | Tests for reuse → family revoked |
| XSS | React escaping, no `dangerouslySetInnerHTML`, strict CSP via Caddy, no tokens in localStorage | CSP header test, ESLint rule |
| CSRF | API uses bearer tokens; the refresh cookie is SameSite=Strict + custom header | Test |
| SQL injection | EF Core parameterisation. Raw SQL only through `FormattableString` / Dapper parameters; analyzer bans string-concatenated SQL | Analyzer + review |
| Mass assignment | Explicit command DTOs, no entity binding, no tenantId in DTOs | Architecture test |
| Malicious uploads | Size limit (2 MB images), magic-byte check, re-encode images, random storage keys, served with `Content-Disposition` and `X-Content-Type-Options: nosniff` | Tests with polyglot files |
| Financial tampering | Append-only ledgers (trigger + no grants), cancellation instead of delete, audit with old/new values | DB tests that UPDATE/DELETE fail |
| Duplicate submissions | `client_transaction_id` unique + Idempotency-Key | Test #8 and web double-submit test |
| Secrets exposure | Secrets only via environment / Docker secrets; nothing secret in web or mobile bundles; `appsettings.*.json` hold no secrets; gitleaks in CI | CI scan |
| Logging leaks | Serilog destructuring policy masks passwords, tokens, OTPs; no request bodies logged for auth endpoints | Unit test on log policy |
| Super Admin compromise | TOTP required, separate login path `/platform`, IP allow-list option, all actions audited | Review |
| Abuse / DoS by one tenant | Per-tenant and per-IP rate limiting (ASP.NET Core rate limiter), page size caps, export jobs queued | Load test |
| Lost device with offline data | PIN/biometric gate, offline grace period, device revocation, no tokens in SQLite | Mobile tests |

### 3.2 Residual risks to accept or address

- **Shared database**: a severe PostgreSQL vulnerability or a misconfigured role could expose all tenants. Mitigated by RLS and least-privilege roles. Database-per-tenant remains an option for large tenants later.
- **Offline stock accuracy** cannot be guaranteed by design. The conflict process makes this visible rather than hiding it.
- **Self-hosting operator skill**: backups, TLS and updates depend on whoever runs the server. Phase 10 manuals and the backup-verification job reduce this.

## 4. Scalability assessment

| Dimension | v1 capacity (single 4 vCPU / 8 GB server) | First bottleneck | Next step |
|---|---|---|---|
| Tenants | Hundreds to low thousands of small shops | Connection count | PgBouncer; RLS switches to `SET LOCAL` |
| Concurrent billing | Tens of counters per tenant | Row locks on hot products / sequence row | Fine for SMB. Per-counter series if ever needed |
| Ledger size | Tens of millions of stock/audit rows | Index size, report scans | Monthly partitions, read replica for reports |
| API | One instance handles SMB load | CPU on PDF/Excel generation | Background jobs for exports; second API instance + Valkey cache |
| Files | Local volume | Disk / backups | S3-compatible storage adapter |
| Noisy neighbour | Rate limits, page size caps | Heavy reports | Report queue, per-tenant concurrency caps |

The modular monolith can be split along module lines (Reports first, then Sync) if real load shows a need. Not before.

---

## 5. Open questions: please answer or accept the proposed default

| # | Question | Proposed default |
|---|---|---|
| **Q1** | **Primary market is India (GST, INR, Indian fiscal year)?** | Yes, India only for v1 |
| **Q2** | Offline sales that exceed server stock: allow negative and flag, or hold for approval? | Allow negative + flag (C1) |
| **Q3** | One invoice series per mobile device acceptable? | Yes (C2) |
| **Q4** | Build Sales (Phase 5) before Purchases (Phase 4)? | Yes |
| **Q5** | Stock valuation: weighted average cost or FIFO? | Weighted average |
| **Q6** | Should Product Management be a *core* feature that cannot be disabled? | Yes |
| **Q7** | May a tenant run Sales with Inventory disabled (billing without stock)? | Yes |
| **Q8** | Super Admin access to tenant business data: metadata only, or full read? | Metadata only |
| **Q9** | Tenant self-registration: needs Super Admin approval? | Yes, approval required |
| **Q10** | Is a GitHub repository already created? Public or private? (affects free CI minutes) | Private repo; I'll set up git locally first |
| **Q11** | The existing Visual Studio Razor Pages template in `Inventory Management System/`: OK to remove it when Phase 0 starts? | Yes, replace it |
| **Q12** | Local environment: Phase 0 needs **Docker Desktop** (for PostgreSQL), **Node.js LTS** and **pnpm**. Neither PostgreSQL nor Docker is on this machine. OK to proceed with Docker Desktop? | Yes, Docker Desktop (you install it) |
