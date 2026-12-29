# 06 · Frontend UI Navigation and Screen Structure

Status: **Draft for review** · Covers item 12 of the First Task.

## 1. Web app shell

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ [Logo] Business name ▾ (branch switcher)        🔍 Search (Ctrl+K)  🔔3  👤 ▾│
├───────────────┬──────────────────────────────────────────────────────────────┤
│ Dashboard     │  Page title                               [Primary action]   │
│ Products      │  Filters ▾  Search…                         Export ▾         │
│ Inventory     │  ┌──────────────────────────────────────────────────────┐    │
│ Purchases     │  │ Reusable DataTable: sort · paginate · column toggle  │    │
│ Sales & Bill. │  │                                                      │    │
│ Orders & Inv. │  └──────────────────────────────────────────────────────┘    │
│ Customers     │                                                              │
│ Suppliers     │                                                              │
│ Finance       │                                                              │
│ Reports       │                                                              │
│ Notifications │                                                              │
│ Branches & WH │                                                              │
│ Users         │                                                              │
│ Audit Logs    │                                                              │
│ Settings      │                                                              │
│ ───────────── │                                                              │
│ Logout        │                                                              │
└───────────────┴──────────────────────────────────────────────────────────────┘
```

- Sidebar items appear only if **feature enabled ∧ user has the menu's view permission** (from `/me/context`).
- A route the user can't open (bookmarked URL) shows a friendly card instead of a blank page or an error: *"Purchase Management isn't enabled for your business. Contact your platform administrator."* (feature) or *"You don't have access to this page. Ask your business owner."* (permission).
- Below 1024 px the sidebar collapses to icons, and below 768 px it becomes a drawer. Forms are single-column on small screens.
- Light theme by default, optional dark theme (Tailwind `dark` class, stored per user). Neutral palette with one brand accent and semantic colours: success green, warning amber, danger red.
- Ctrl+K command palette: jump to any screen, product, customer or invoice number.

## 2. Route map

| Area | Routes (screens) | Feature | Key permission |
|---|---|---|---|
| Auth | `/login`, `/forgot-password`, `/reset-password`, `/register` (new business) | — | — |
| Dashboard | `/` | — (cards hide per feature) | `dashboard.view` |
| Products | `/products` list · `/products/new` · `/products/:id` (tabs: Details, Units & Barcodes, Suppliers, Stock, History) · `/products/categories` · `/products/units` · `/products/labels` (barcode label printing) | PRODUCTS (+BARCODE) | `products.*` |
| Inventory | `/inventory/stock` (by product / warehouse / category) · `/inventory/ledger` · `/inventory/adjustments` (+new) · `/inventory/counts` (physical verification) · `/inventory/batches` · `/inventory/expiry` · `/inventory/transfers` | INVENTORY, BATCH_TRACKING, EXPIRY, STOCK_TRANSFER | `inventory.*` |
| Purchases | `/purchases/orders` · `/purchases/receipts` · `/purchases/bills` · `/purchases/quick` · `/purchases/payments` · `/purchases/returns` | PURCHASES | `purchases.*` |
| Sales & Billing | `/billing` (**POS screen**, full height, minimal chrome) · `/sales/payments/collect` | SALES | `sales.invoice.create` |
| Orders & Invoices | `/sales/invoices` (+ `:id` with print/PDF/cancel) · `/sales/quotations` · `/sales/orders` · `/sales/returns` · `/sales/credit-notes` | SALES | `sales.*` |
| Customers | `/customers` · `/customers/:id` (tabs: Overview, Invoices, Payments, Ledger) | CUSTOMERS | `customers.*` |
| Suppliers | `/suppliers` · `/suppliers/:id` (tabs: Overview, Purchases, Payments, Returns, Ledger) | SUPPLIERS | `suppliers.*` |
| Finance | `/finance/cash` (open/close day) · `/finance/accounts` · `/finance/transactions` · `/finance/expenses` · `/finance/income` · `/finance/receivables` · `/finance/payables` | FINANCE, EXPENSES | `finance.*` |
| Reports | `/reports` (catalogue grouped: Sales, Purchases, Stock, Parties, Finance, Tax) · `/reports/:reportCode` | ADVANCED_REPORTS + each report's own feature | `reports.*` |
| Notifications | `/notifications` (history, filters, mark all read) + bell dropdown | NOTIFICATIONS | — |
| Branches & Warehouses | `/org/branches` · `/org/warehouses` · `/org/devices` | MULTI_BRANCH / MULTI_WAREHOUSE (single default ones always exist) | `org.manage` |
| Users | `/users` · `/users/:id` (roles, permission overrides, branches, sessions, login history) | — | `users.manage` |
| Audit Logs | `/audit` | AUDIT_LOGS | `audit.view` |
| Settings | `/settings/business` (profile, logo, GST) · `/settings/billing` (invoice prefix, rounding, print template, negative stock) · `/settings/notifications` · `/settings/payment-methods` · `/settings/backup` (tenant data export) | — | `settings.manage` |
| Sync | `/sync/conflicts` | OFFLINE_BILLING | `sync.resolve` |
| Profile | `/me` (profile, password, sessions, theme) | — | — |
| **Platform (Super Admin)** | `/platform` dashboard · `/platform/tenants` · `/platform/tenants/:id/{profile,features,usage,audit}` · `/platform/plans` · `/platform/features` (catalogue, read-only in v1) · `/platform/audit` · `/platform/system` (backups, health) | — | platform permissions |

## 3. Billing (POS) screen

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Billing · Main Branch · Counter 1        Cash session: OPEN     ● Online     │
├──────────────────────────────────────────────────┬───────────────────────────┤
│ [F2] Scan or search product… (autofocus)         │ Customer [F4]             │
│ ┌──────────────────────────────────────────────┐ │  Walk-in ▾  📞 phone      │
│ │ #  Item            Qty  Unit  Rate  Disc  Amt│ ├───────────────────────────┤
│ │ 1  Biscuits 100g   10   PCS   10.00  0  100.0│ │ Subtotal (incl.)  311.00  │
│ │ 2  Salt 1kg         2   PKT   28.00  0   56.0│ │ Discount [F6]     −11.00  │
│ │ 3  Rice (loose)   2.5   KG    62.00  0  155.0│ │ Taxable @5%       285.71  │
│ │    ↑↓ select · +/− qty · Del remove          │ │ CGST 7.14 · SGST 7.14     │
│ └──────────────────────────────────────────────┘ │ Round off          +0.01  │
│                                                  │ ───────────────────────── │
│ Last bill: MUM/26-27/0412 ₹846  [Reprint]        │ TOTAL            ₹300.00  │
│                                                  │ [F8] Payment: Cash ▾ UPI  │
│                                                  │ [F12] Save & Print        │
└──────────────────────────────────────────────────┴───────────────────────────┘
```

- No popups during the normal flow: payment entry is an inline panel, and only "cancel the whole bill" asks for confirmation.
- The page stays usable on a tablet. On a phone, billing happens in the mobile app.
- If the network drops on the web, the screen shows *Offline: bills cannot be saved* and keeps the cart. Offline billing is a **mobile-app** capability.

## 4. Dashboard

The dashboard has a row of KPI cards. Each card is shown only when its source feature is on and the user can see it: *Products · Units in stock · Stock value · Today's sales · Today's purchases · This month's sales/purchases · Estimated gross profit · Low stock · Out of stock · Receivable · Payable*. Below the cards: a 30-day sales trend (Recharts area chart), top 5 products, a low-stock list with "Create PO" (if Purchases is on), and recent invoices.

## 5. Reusable component kit (shadcn/ui based)

`DataTable` (server-side paging/sort/filter, URL-synced state, column visibility, CSV/Excel/PDF export buttons) · `EntityCombobox` (async search for product/customer/supplier) · `MoneyInput` / `QuantityInput` (decimal-safe, unit-aware) · `DateRangePicker` with presets (Today, This week, This month, This FY) · `FormField` (React Hook Form + Zod, inline errors) · `ConfirmDialog` · `EmptyState` (icon + message + primary action) · `FeatureGate` / `Can` (hide/show by feature + permission) · `StatusBadge` · `PageHeader` · `StatCard` · `Toast` (sonner).

## 6. Mobile app screens (Expo Router)

```
(auth)  Sign in · Set PIN · Unlock (PIN/biometric)
(tabs)  Bill  │  Products  │  Customers  │  More
Bill        → new bill (scan with camera / search), cart, payment, print/share PDF
            → Today's bills (local + synced), reprint
Products    → search & scan, product detail with last-synced stock per warehouse
Customers   → list, add (offline OK), detail with outstanding, collect payment
More        → Sync status & queue (pending / conflicts / errors, "Sync now")
            → Stock check (scan → qty), Physical count (online)
            → Day summary (device), Settings (printer, theme), Sign out
```

The app is shown only to tenants with `MOBILE_APP`, and the offline bits only with `OFFLINE_BILLING`. Sign-in for a tenant without the feature says so clearly.

### 6.1 Faster billing on the phone (2026-12-30)

The first step of the phone UI redesign. The same screens serve server mode and the phone-only shop.

- **Tap a product tile to add one.** The tile pops (React Native's own `Animated`, native driver) and the phone gives
  a light vibration (`mobile/src/haptics.ts`, expo-haptics). A product with no stock still adds, with a warning
  vibration and the old notice. **Holding a tile** opens a quantity sheet from the bottom: type the number (0.5 kg)
  or tap 1 / 2 / 3 / 5 / 10; **Remove** takes it off. The − / + row under a tile on the bill stays.
- **Cart bar** stays at the bottom: items and total (it bumps when it changes). Its left side opens the bill
  (customer, discount); **Take payment →** goes straight to payment for a walk-in customer.
- **Payment** slides up from the bottom (`animation: 'slide_from_bottom'`). The ways to pay are big buttons
  (Cash, UPI, Card/Bank, Split, Credit); cash has quick amounts (Exact and the next round notes, e.g. ₹500), and the
  change to give back is shown large. The money rules are unchanged.
- **Bill saved:** a green tick pops in with the amount, bill number and change (`mobile/src/BillDone.tsx`), with
  **Next bill →** first, then sending and cancelling as before. A bill saved without internet shows the same.
- **Kept small and cool:** only expo-haptics is added (a few KB; a vibration of a few milliseconds, only on a tap). No
  reanimated or gesture-handler. Animations run on the native side and stop when done.

### 6.2 New Home on the phone (2026-12-30)

`mobile/src/screens/HomeScreen.tsx`, shared by server mode and the phone-only shop; the same `/api/v1/dashboard` answer.

- **Top card** (SIMS navy): greeting, shop, **today's sales** large, bills, and the change from yesterday (from
  `salesTrends.daily`), green ▲ or red ▼.
- **Quick buttons**, at most four, only what the user may do: New bill, Recent bills, Record stock, Add product,
  Customers.
- **Needs attention**: out of stock (with up to 3 names), running low, customer dues, and on the owner's phone the
  products from staff phones waiting for approval (`attention` prop from `ShopWorkspace`). A green tick when empty.
- **Last 7 days**: bars drawn with plain views (no chart library); tap a bar for that day.
- Then week, month, profit and stock value, and the top 3 best sellers. The Everyone / Only mine switch stays.

Next steps offered: icons, tab bar and SIMS colours; disappearing messages, loading placeholders, large text and dark
mode.
