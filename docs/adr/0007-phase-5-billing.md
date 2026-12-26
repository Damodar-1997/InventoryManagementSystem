# ADR 0007: Phase 5 part A (billing): GST maths, one atomic bill, payments and cancellation

- **Status:** Accepted
- **Date:** 2026-12-26
- **Phase:** 5 (part A)

## Context

Phase 5 is sales and billing (docs/design/07-roadmap.md). It is split in two. Part A, built here, covers customers and
their ledger, the GST calculation, the billing counter, invoices, cash/UPI/card and split payments, credit and advance
payments, collecting payments later, cancelling invoices, and A4 and thermal printing. Part B comes later: quotations
and proforma invoices, sales orders with stock reservations, returns with credit notes, and PDF. The exit criteria are
critical tests #4 (stock decreases after billing), #6 (cancelling restores stock), #11 (partial payments keep balances
right) and #12 (a failed bill leaves nothing behind), plus GST test vectors in both languages and a billing UI test.

Phase 4 (purchases) is not built yet. Billing does not depend on it: stock comes from opening stock and stock-in.

## Decision

**One calculation, two languages.** The bill is calculated in C# (`Inventory.Domain.Billing.BillCalculator`) and in
TypeScript (`packages/shared/src/bill.ts`), in integer paise with half-up rounding. Both run the same hand-worked cases
(`packages/shared/src/bill-vectors.json`), so the total the cashier sees is the total the server saves. Rules: line
discount first, then the bill discount spread over the lines by value (the remainder on the last line); a price that
includes tax is backed out to the taxable value; CGST and SGST are equal halves inside the state, IGST across states;
round-off to the rupee when switched on. The server never trusts the app's totals: it recalculates from prices it loads
itself.

**Tax invoice or bill of supply.** A business with the GST feature on and the regular scheme issues tax invoices;
otherwise bills of supply with no tax. Place of supply is the customer's state (from their GSTIN when they have one),
else the shop's.

**One transaction per bill.** Saving a bill locks the customer, takes the next invoice number, posts the stock out
through the Phase 3 posting service, records the cost of each line, posts the customer's ledger, applies any advance,
records each payment with its receipt number, moves the money into the right account and writes the audit entry,
all in one database transaction. If any step fails, nothing is saved and the number is not used (test #12).
Locks are always taken in the same order: customer, invoices, payments, stock, accounts.

**Payments.** A walk-in bill must be paid in full; the screen shows the change for cash handed over and records only
the bill amount. A customer's bill can be paid in part, within their credit limit. Money collected later is applied to
one invoice, or to the oldest unpaid invoices first; anything extra is kept as an advance and used on their next bill.
Payment methods (cash, UPI, card, bank transfer) are created for each new business and point to money accounts
(counter cash, bank). Account balances move by SQL increments, never by overwriting a value read earlier.

**Ledgers are append-only.** The customer ledger and the money-account ledger only ever get new rows. The application
role has no `UPDATE` or `DELETE` on them, and a trigger refuses both for every role.

**Invoices are never rewritten.** A trigger refuses deleting an invoice or its lines, changing the number, date,
customer, amounts, cost or place of supply, and un-cancelling. Cancelling is a new set of entries: stock reversal rows
at the original cost, the payment allocations marked released (not deleted), a ledger credit, and refunds as their own
payment records. Cancelling is allowed in the month of the invoice only; after that it will need a credit note (part B).

**Duplicate bills.** Each bill and receipt carries a request id from the app, kept until the bill is saved, so pressing
Save twice or retrying after a network error cannot bill twice. A unique index backs this under concurrency (five
parallel identical requests give one 201 and four 200s in the tests).

**Printing.** The browser prints the invoice from the page: an A4 layout (seller and buyer, HSN, taxable value, GST per
rate, amount in words) and an 80 mm receipt layout, chosen at the counter and remembered on that computer. No PDF
library is needed for this; PDF comes with part B.

**Counter screen.** Built for the keyboard: F2 search or scan, Enter adds, +/− change the quantity, F4 customer,
F6 bill discount, F8 payment, F12 or Ctrl+Enter save and print, Esc clear. A barcode scanner types the code and Enter;
an exact barcode match adds the product in the scanned pack unit.

## Consequences

- No new dependencies; the licence inventory is unchanged.
- Sales returns, credit notes, quotations, sales orders with reservations, and PDF are part B, built only when asked.
- Offline billing on the mobile app (Phase 9) will reuse the same calculation and request ids.
