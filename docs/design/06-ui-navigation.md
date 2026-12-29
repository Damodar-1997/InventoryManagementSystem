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

- **"+ Add" under a tile adds one** (since 2026-12-30 a tap on the picture itself does nothing, so scrolling never
  adds by mistake; the owner asked for it). The tile pops (React Native's own `Animated`, native driver) and the phone gives
  a light vibration (`mobile/src/haptics.ts`, expo-haptics). A product with no stock cannot be added (§6.5):
  a short message and a warning vibration say so. **Holding a tile** opens a quantity sheet from the bottom: type the number (0.5 kg)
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

### 6.3 Icons, tab bar and SIMS colours (2026-12-30)

- **Icons: Lucide** (`lucide-react-native`, ISC), the same set as the website, drawn with the react-native-svg already
  in the app. `mobile/src/icons.tsx` imports **each icon on its own** (`lucide-react-native/icons/<name>`, about
  0.5 KB each), so only the ~26 icons used are in the app, never the 1 600 of the set (checked in the bundle: about
  +50 KB). A name must be added there before use.
- **Tab bar** (`tabBar.tsx`, `tabOptions.tsx`), the same in server mode, the phone-only shop and the app owner side:
  Home · Stock · **Bill** · Customers · More. Bill is a **round navy ₹ button raised in the middle** (a light vibration
  on tap); it still opens the Bill tab. A cashier without the dashboard starts on Bill.
- **Badges:** Stock shows how many products are low or out (from the dashboard answer Home already loads; none without
  the dashboard permission); on the owner's phone More shows the staff products waiting for approval.
- **Colours:** `colors.navy` (#0b1f4d, the logo's navy) for the Home top card and the Bill button; the rest keeps the
  web's Classic Blue.
- Icons also on Home (quick buttons, Needs attention, the change arrow), billing (search, Scan), the payment buttons
  (cash, UPI QR, card, split, credit) and the bill-saved tick.

### 6.4 Short messages, placeholders, empty screens, dark mode, large text (2026-12-30)

- **Short messages with Undo** (`toastStore.ts` `showToast`, drawn by `ToastHost` in `toast.tsx`, once in App.tsx): a
  dark bar above the tab bar that goes by itself (about 3 s, 5 s with Undo). Taking a product off the bill shows
  "Removed …  Undo" (the line goes back to its place); **Clear** on the bill clears at once with Undo instead of a
  "Clear the bill?" pop-up (`bill.discard`). "Saved." in the shop settings and "Product saved" (when there is nothing
  to choose) are short messages too. Pop-ups stay only for questions that cannot be undone (sign out, remove a phone,
  replace everything, delete a role).
- **Loading placeholders** (`Loading` in `ui.tsx`): grey shapes that softly pulse in the shape of what comes, `list`
  rows (default), `home` (Home's cards), `lines` (inside a card) and the Bill screen's product tiles (`TileSkeleton`).
  A spinner stays only while the app starts. The pulse runs on the native driver and stops when the data is there.
- **Empty screens** (`Empty`): a round picture, what it means, a hint and, where there is one thing to do, a button.
- **Dark mode and large text:** chosen in **More → Look** (Same as phone / Light / Dark; Normal / Large ×1.15 /
  Larger ×1.3). See [ADR 0024](../adr/0024-look-chosen-at-start.md): `theme.ts` reads the choice synchronously from
  SecureStore before any screen module runs, picks the light or dark palette, and every style is made with `sheet()`
  (StyleSheet.create plus the text size). Navigators get `navTheme`; the status bar follows. Changing the look saves
  it and makes every style again in place, then draws the open screens again on the same screen, with no restart
  (`setLook`, `live()`, `LookNavigation`; ADR 0024 "Update"). Dark uses dark grey surfaces (#0f1117 / #1a1c25), not pure black.
- **Colour** (2026-12-30, the owner asked for themes): Blue, Green, Orange or Purple, from the web themes Classic Blue,
  Emerald, Saffron and Royal Purple. Each has a light and a dark set of four values (`primary`, `navy`, `primarySoft`,
  `chart`, `accents` in `theme.ts`) laid over the light or dark palette; the rest (text, surfaces, green/amber/red)
  stays. Chosen in the same Look card and applied the same way (saved in `ims.look`, shown at once), so it costs no
  battery. Dark shades stay dark enough for white text on buttons.

### 6.5 A quantity stops at the stock (website and phone, 2026-12-30)

- The owner asked that a bill never takes more than the stock, **always**: the billing screens stop it while it is
  typed, also when **Allow stock below zero** is on (that switch still counts for stock adjustments and offline sync).
  The server refuses a bill over the stock on save (`409 insufficient_stock`) unless that switch is on.
- One rule for both: `maxLineQuantity` in `packages/shared/src/stockLimit.ts` (tested). Stock is counted in the base unit
  (a box of 12 takes 12), lines of the same product share it, a chosen batch also stays within that batch, and the
  result is rounded down to the unit's decimals.
- **Website** (`BillingPage`): Add, +, typing, a new unit or batch stop at the stock; a line under **Order** says
  "Only 4 PCS of Soap in stock." or "… is out of stock."; Add and + are off when nothing more fits.
- **Phone** (`bill.tsx`): `add` and `setQuantity` stop at the stock and show a short message (toast); `add` returns
  false when nothing fits, so the Bill screen gives the warning vibration. Offline it uses the stock of the saved copy.
- The server and the phone-only shop still check on save (stock may change between screen and save).

### 6.7 Categories and changing a product on the phone, online and offline (2026-12-30)

- The phone-only shop already had both screens; they moved to `mobile/src/screens/CatalogScreens.tsx` (routes
  `Categories`, `EditProduct`) and now serve the server mode too: both modes answer the same `/api/v1/categories` and
  `/api/v1/products/{id}` (+ `/status`) paths, and permissions come from `useAuth` (the shop provides it as well).
- Online: **More → Categories** (`products.view`; adding and changing need `categories.manage`); **Change product details** on the
  product page (`products.manage`). A shop's staff phone still changes nothing (design 11 §6).
- The save sends `version` (the server refuses a stale save with 409) and keeps `maxStockLevel`, `trackingMode` and
  `trackExpiry` as they are; units and barcodes are left out, so the server keeps them. Those stay on the website.
- **+ New category** on Add product opens Categories on a new category and comes back once it is saved; the category
  list there refreshes.

### 6.8 New sign-in look, website and phone (2026-12-30)

The owner gave a SIMS sign-in design (navy-teal, warehouse picture, feature list).

- **Website** (`web/src/features/auth/AuthLayout.tsx`, used by sign-in, register, forgot password and first sign-in):
  on a wide screen (`lg`) the owner's picture `public/login-art.webp` (180 KB, loaded only there) fills the left 56%
  with a rounded edge; the white card on the right has the logo and full name, the title, person and lock icons on the
  boxes (`Field` `icon`), **Remember me** with **Forgot password?** on one line, a tall **Sign in** button with an icon
  and no Register link (the owner asked to remove it, 2026-12-30: businesses are opened by the app owner; `/register`
  still works when typed). On a narrow screen only the card shows, on a navy-teal gradient.
  The button keeps the person's colour theme. The picture's words are English only.
- **Remember me** (ticked by default, as before): off sets `ims.rememberMe = 0` in the browser and every request then
  carries `X-Remember-Me: no` (`lib/remember.ts`, the fetch of both API clients), so the server
  (`AuthEndpoints.Respond`) sets the refresh cookie without an expiry on sign-in and on every refresh. The session
  still ends on the server at its usual time. Tested on both sides.
- **Phone**: no picture (app size). `mobile/src/BrandHeader.tsx`: a navy band with two soft teal circles, the logo,
  SIMS, the full name, "Manage inventory smarter and faster" and a short line; plain views, brand colours fixed in
  every theme, light status bar. It tops the server sign-in and every `Page` (shop sign-in, app owner password, staff
  phone, "Use on this phone only", set-up). No Remember me on the phone: it keeps the sign-in anyway, and the shop
  phone signs out from More or Switch.
