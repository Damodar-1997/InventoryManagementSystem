# ADR 0019: Screens in English, Telugu and Hindi

**Status:** Accepted (2026-12-28).

## Context

Many shop owners and cashiers read Telugu or Hindi more easily than English. The user asked that the website and the
phone app support both, chosen by each user, not by the business.

## Decision

- **Per user, on the server.** `identity.users.language` (null = English; migration `UserLanguage`).
  `PUT /api/v1/me/language { language: "en" | "te" | "hi" }` saves it for the signed-in user (any user, the Super
  Admin too); `/me/context` returns it as `user.language`. The website and the phone follow it after sign-in, so the
  choice moves with the person to every device.
- **Before sign-in** each device uses the language last chosen on it (web: `localStorage`; phone: SecureStore), so
  the sign-in screens can be read too.
- **No library.** A small `translate(language, text, vars)` in `@ims/shared` (`src/i18n.ts`) with one word list per
  language (`src/i18n/te.ts`, `src/i18n/hi.ts`). The key is the English text on the screen, so:
  - a missing translation shows the English text, never a blank or a code;
  - screens are translated step by step, each one by wrapping its texts in `t(...)`;
  - `{name}` places are filled from values (`t('Page {n}', { n })`).
  A test checks that Telugu and Hindi have the same words and keep every `{place}` of the English.
  Libraries such as i18next (MIT) were not needed for this and would add a dependency to both apps.
- **Shared store.** `languageStore` in `@ims/shared`; the web (`lib/i18n.ts`, `useT()`) and the phone (`src/i18n.ts`,
  `useT()`) read it with React's `useSyncExternalStore`. The web sets `<html lang>`.
- **Pickers.** Web: a language box at the top of every page, on the sign-in pages and on My account. Phone: buttons on
  the sign-in screen and on More. Each language is shown in its own script (తెలుగు, हिन्दी).
- **First screens translated:** sign-in, the menus, My account (headings), the list paging bar; on the phone, sign-in,
  the tabs and screen titles, Home and More.

## Stage 2: billing (2026-12-28)

- **Website:** the billing counter (`BillingPage`), the payment box, the "Saved" box, sending a bill
  (`ShareBill`: WhatsApp and e-mail) and the UPI QR box. Also the "Loading…" spinner and the dialog's Close button,
  which every screen uses.
- **Phone:** New bill and the bill (`BillScreen`), Payment, the saved bill and Recent bills (`InvoiceScreen`),
  choosing the bill's customer (online and offline), "Saved on this phone", and Show/Hide on secret boxes.
- `balanceText` (web) takes an optional `t`, so "₹300.00 due / advance / Settled" can be translated where it is shown.
- **Stays in English:** what goes to the customer — the printed bill (`InvoicePrint`) and the WhatsApp and e-mail
  text of a bill. The customer may not read the cashier's language, and a GST invoice is usually in English. Error
  messages from the shared bill maths (`BillError`) and from the server also stay in English for now.
- A web test opens the counter in Telugu, takes the payment and saves the bill.

## Consequences

- The other screens show English until they are translated. Next: products and stock, customers and payments
  (including the invoice list and invoice page on the website), then the rest.
- Server messages (errors) stay in English for now. They carry a stable `code`, so the apps can show translated
  words for the common ones later.
- Numbers, money and dates keep the Indian English format (₹1,23,456.00), which people already read on bills.
- The translations need a check by a native speaker before wide use.
