# 04 · Inventory Strategy, Purchase and Billing Workflows

Status: **Draft for review** · Covers items 9 and 10 of the First Task.

---

## 1. Inventory and stock calculation strategy

### 1.1 Ledger plus balance

- **`inventory.stock_transactions` is the source of truth.** It is an append-only ledger with one signed row per product/warehouse/batch movement, in the product's **base unit**.
- **`inventory.stock_balances` is a materialised current position** per (warehouse, product, batch). It is updated **in the same database transaction** as the ledger rows that explain the change.
- Only one component writes to either table: `IStockPostingService` in the Inventory module. Sales, Purchases, Transfers and Adjustments all call it. No other code path can change stock, and an architecture test enforces that.
- A nightly **reconciliation job** checks `SUM(stock_transactions.quantity) = stock_balances.qty_on_hand` for every balance row. Any difference raises a critical notification to Owners and is logged. It should never happen, so if it does, it is treated as a bug.

### 1.2 The posting algorithm (used by every stock-moving document)

```
PostStockMovements(document, lines[]):            -- caller already opened a DB transaction
  1. Normalise each line to base unit: base_qty = qty × conversion_factor
  2. Sort lines by (warehouse_id, product_id, batch_id)        ← fixed lock order prevents deadlocks
  3. SELECT … FROM stock_balances WHERE (…) FOR UPDATE           ← lock; create missing rows with
                                                                   INSERT … ON CONFLICT DO NOTHING first
  4. For each OUT line:
       available = qty_on_hand − qty_reserved (+ own reservation if invoicing a reserved order)
       if available < base_qty and not tenant.allow_negative_stock → throw InsufficientStock(lines…)
  5. For each IN line: recompute weighted average cost (1.4)
  6. UPDATE stock_balances SET qty_on_hand = qty_on_hand + signed_qty, avg_unit_cost = …
  7. INSERT stock_transactions (signed qty, unit_cost, total_cost, balance_after, reference…)
  8. Collect threshold crossings (qty fell to ≤ min_stock_level, or to ≤ 0) → notifications
```

**Concurrency:** two counters selling the last 3 units at the same moment both reach step 3. The second waits for the first to commit, then re-reads the balance and fails with `insufficient_stock` (or goes negative only if the tenant allows it). READ COMMITTED isolation with row locks is enough. Test #9 runs 20 parallel sales against stock of 10 and expects exactly 10 to succeed and the balance to end at 0.

### 1.3 Movement types

| Operation | txn_type | Sign | Source document | Cost used |
|---|---|---|---|---|
| Opening stock | `opening` | + | stock_adjustment (type opening) | entered cost |
| Manual stock in / out | `stock_in` / `stock_out` | ± | stock_adjustment | entered / WAC |
| Goods received | `purchase_receipt` | + | goods_receipt | landed cost |
| Receipt cancelled | `purchase_receipt_cancel` | − | goods_receipt | original cost |
| Purchase return | `purchase_return` | − | purchase_return | WAC |
| Sale | `sale` | − | sales_invoice | WAC (snapshot to invoice item) |
| Invoice cancelled | `sale_cancel` | + | sales_invoice | original snapshot cost |
| Customer return | `sales_return` | + | sales_return (resaleable lines only) | original snapshot cost |
| Damaged / expired | `damage` / `expiry_writeoff` | − | stock_adjustment | WAC |
| Correction / physical count | `correction` / `physical_count` | ± | stock_adjustment | WAC |
| Transfer | `transfer_out` / `transfer_in` / `transfer_cancel` | −/+ | stock_transfer | WAC of source |

A return of a damaged item posts `sales_return` (+), then `damage` (−) straight after. Both movements are then visible, and the loss lands in the damage report.

### 1.4 Valuation: weighted average cost (proposed)

On every IN movement: `new_avg = (old_qty × old_avg + in_qty × in_cost) / (old_qty + in_qty)`. If `old_qty ≤ 0`, the average becomes `in_cost`.

- **COGS** for a sale = `base_qty × avg_unit_cost` at posting time, **stored on the invoice line** (`unit_cost`). Profit reports never recompute history.
- Batch-tracked products keep a cost per batch row, so batch-level valuation is exact.
- Stock value = `Σ qty_on_hand × avg_unit_cost` per balance row.
- FIFO is the alternative. It is more accurate when prices move a lot, but needs cost layers. WAC is the common choice for Indian SMB software and is far simpler to get right. **Decision needed** (see 09).

### 1.5 Opening and closing balances

The ledger gives both, for any period and any filter:

- `opening(product, warehouse, D) = Σ quantity WHERE occurred_at < D_start` (tenant time zone)
- `closing = opening + Σ movements in [D_start, D_end]`
- Each row's `balance_after` gives instant running balances in the stock card view.

If long-range reports get slow, add a nightly `stock_daily_snapshots` table (in 02, growth path).

### 1.6 Reservations

- Confirming a sales order (with `reserve_stock = true`) adds to `stock_balances.qty_reserved` and `sales_order_items.qty_reserved`, under the same locking rules. **Available = on hand − reserved**.
- Invoicing the order turns the reservation into a sale. Cancelling the order releases it.
- Reservations are not ledger movements, because nothing has physically moved. They are therefore not in `stock_transactions`. The order lines are their audit trail.

### 1.7 Batches and expiry

- With `BATCH_TRACKING` enabled, products with `tracking_mode = 'batch'` need a batch on every IN line. On OUT lines the billing screen **suggests FEFO** (first-expiry-first-out) and the user can change it.
- With `EXPIRY` enabled, batches carry an `expiry_date`. A daily job raises `expiry_alert` notifications at configurable thresholds (default 30 and 7 days) and on the day itself. Selling an expired batch is blocked unless the user has `inventory.sell_expired` (default: nobody).

### 1.8 Physical stock verification

1. Start a count (type `physical_count`) for a warehouse, optionally one category. The system snapshots `system_qty` per line.
2. Staff enter `counted_qty`, on mobile with a barcode scanner.
3. Review the variances, then **Post**: one `physical_count` movement per non-zero difference. Movements that happened *during* the count are shown as a warning, so they are not double-counted.

---

## 2. Purchase workflow

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> Approved: approve (purchases.order.approve)
  Draft --> Cancelled
  Approved --> PartiallyReceived: GRN posted (some qty)
  PartiallyReceived --> PartiallyReceived: more GRNs
  Approved --> Received: GRN posted (all qty)
  PartiallyReceived --> Received
  PartiallyReceived --> Closed: close short (rest not coming)
  Approved --> Cancelled: no receipts yet
  Received --> Closed: bill matched & fully paid
```

### 2.1 Three documents, one rule each

| Document | Effect | Never does |
|---|---|---|
| **Purchase Order** | Commitment to the supplier. No stock or money effect. | — |
| **Goods Receipt (GRN)** | **Stock IN** at landed cost, increases `po_item.qty_received` | Create a payable |
| **Purchase (supplier bill)** | **Payable**: supplier ledger credit, input GST recorded | Move stock |

**Quick purchase** (the common small-shop case): one screen, *"Supplier bill received with goods"*. It creates the Purchase and its GRN together in one transaction, so the shop owner never sees three documents.

### 2.2 Posting a goods receipt (one transaction)

1. Lock the PO lines and validate `qty_received + new_qty ≤ qty_ordered` (over-receipt only with permission `purchases.over_receive`).
2. Create or find batches (when batch-tracked).
3. `PostStockMovements(+)` at landed unit cost. Freight and other charges are allocated to lines **by value**, and recoverable GST is excluded from cost.
4. Update the PO status, `product_suppliers.last_purchase_price` and the product's purchase price if the tenant setting "update cost on purchase" is on.
5. Audit entry + `new_purchase` notification.

### 2.3 Posting a purchase bill

1. Validate the totals: line taxable value, CGST+SGST if the supplier's state equals the branch's state, otherwise IGST.
2. Reject a duplicate `(supplier, supplier_bill_no)` (unique index).
3. Ledger entry: `party_ledger_entries` credit for the supplier, and update `suppliers.current_balance` (row lock).
4. Due date = bill date + supplier payment terms.

### 2.4 Supplier payments

Record a payment, then **allocate** it to one or more bills (oldest first by default). Any remainder stays on `unallocated_amount` as an advance to the supplier. Posting writes `payment_transactions` (out of a cash/bank account), a ledger debit, and updates `purchases.amount_paid` and `payment_status`.

### 2.5 Cancellation and returns

- **Cancel GRN**: allowed only if reversing it would not take stock negative, i.e. the goods have not been sold. Otherwise the user must make a **purchase return** for the quantity still on hand. Posts `purchase_receipt_cancel` at the original cost.
- **Cancel purchase bill**: reverses the ledger credit. Payments already allocated to it become unallocated (a supplier advance). They are not deleted.
- **Purchase return**: stock OUT + debit note, which reduces the payable (`settlement = adjust`) or is recorded as a refund received (`refund`).

---

## 3. Sales and billing workflow

### 3.1 Documents

```mermaid
flowchart LR
  Q[Quotation / Proforma<br/>no stock, no ledger] -->|convert| SO[Sales Order<br/>reserves stock]
  Q -->|convert| INV
  SO -->|invoice all/part| INV[Tax Invoice / Bill of Supply<br/>stock OUT + receivable + payments]
  POS[Billing screen<br/>walk-in or customer] --> INV
  INV -->|return items| SR[Sales Return<br/>stock IN]
  SR --> CN[Credit Note<br/>adjust / refund / keep credit]
  INV -->|price correction| CN
  INV -->|cancel, same period only| CX[Cancelled invoice<br/>full reversal]
```

`invoice_type` is chosen automatically:

- `tax_invoice` when `GST` is enabled and the tenant/branch is GST-registered (regular scheme)
- `bill_of_supply` for composition-scheme or unregistered businesses, or when `GST` is disabled
- `cash_memo` for tiny walk-in sales, if the tenant prefers (an option)

### 3.2 Totals calculation (identical code on server, web and mobile)

The algorithm is implemented once in C# (server, authoritative) and once in TypeScript (`packages/shared`, for instant UI totals and offline invoices). **One shared set of JSON test vectors runs against both**, so they cannot disagree.

```
per line:
  gross            = qty × unit_price
  line_discount    = discount_percent → amount, or entered amount
  if price_includes_tax: back out tax: taxable_before_inv_disc = (gross − line_discount) / (1 + rate/100)
  else                   taxable_before_inv_disc = gross − line_discount
invoice discount  → split across lines pro-rata on taxable value (last line takes the rounding residue)
per line:
  taxable          = taxable_before_inv_disc − invoice_discount_share
  if interstate: igst = round2(taxable × rate)   else: cgst = sgst = round2(taxable × rate / 2)
  line_total       = taxable + taxes
invoice:
  grand_total      = Σ line_total + additional_charges (+ their GST if taxable charges)
  round_off        = round to nearest ₹1 if tenant setting on (shown as a separate line)
```

- Place of supply is the customer's state if a GSTIN or state was given, otherwise the branch's state. Inter-state means IGST.
- Rounding is **half-up, to 2 decimals per line per tax**, matching how GST returns are computed.
- **Price controls**: `unit_price < min_selling_price` needs `sales.price.override`. Any change from the list price needs it too, unless the tenant allows free price edits. A discount above the tenant's limit (e.g. 10%) needs `sales.discount.above_limit`. Overrides are recorded on the line (`price_overridden_by`).

### 3.3 Posting an invoice (one transaction, all or nothing)

```mermaid
sequenceDiagram
  participant UI as Billing screen
  participant H as CreateInvoiceHandler
  participant DB as PostgreSQL
  UI->>H: POST /sales/invoices (client_transaction_id, lines, payments[])
  H->>H: gates: auth → tenant → SALES (+GST if taxable) → sales.invoice.create
  H->>DB: BEGIN
  H->>DB: idempotency: SELECT invoice WHERE client_transaction_id → if exists: COMMIT, return it (200)
  H->>H: recompute ALL totals server-side (client totals are only compared, never trusted)
  H->>DB: credit check: customer balance + due ≤ credit_limit (lock customer row)
  H->>DB: PostStockMovements(−) — locks balances, checks availability, captures COGS
  H->>DB: next number: SELECT … FROM document_sequences FOR UPDATE; UPDATE next_number
  H->>DB: INSERT sales_invoices + sales_invoice_items
  H->>DB: INSERT sales_payments + allocations + payment_transactions (per payment method)
  H->>DB: INSERT party_ledger_entries (invoice debit, receipt credit) & UPDATE customer balance
  H->>DB: INSERT audit_logs, notifications
  H->>DB: COMMIT
  H-->>UI: 201 {id, invoiceNo, totals, printUrl}
  Note over H,DB: Any failure → ROLLBACK: no number used, no stock moved, no money recorded (test #12)
```

Numbering is **gap-free**: the sequence row is locked and incremented inside the same transaction, so a rollback gives the number back. The lock is taken *late* (after the stock checks) to keep the time it is held short. This serialises invoice creation **per branch per document type**, which is only a few milliseconds per invoice and fine for SMB volumes.

### 3.4 Payments

- An invoice can carry **multiple payments** (e.g. ₹500 cash + ₹1,200 UPI). Each becomes a `sales_payments` row allocated to the invoice, plus a `payment_transactions` row into the method's account.
- **Partial payment / credit sale**: the remainder stays as `amount_due`. Credit sales to walk-in customers are blocked: a customer record is needed for credit.
- **Advance payment**: a receipt with no invoice (`payment_kind = advance`). It is unallocated until applied to a later invoice. Applying it is an allocation, not new money.
- **Payment collection** screen: pick a customer, see their open invoices, record the amount, auto-allocate oldest first (editable).
- **Refund**: `payment_kind = refund`, money out of an account, linked to a credit note.
- `payment_status` and `amount_paid` are recalculated from allocations inside the same transaction.

### 3.5 Cancellation, returns, credit notes

| Action | Allowed when | Effect |
|---|---|---|
| **Cancel invoice** | The invoice is in the **current GST return period** (tenant setting, default: same month) and has no returns. Needs `sales.invoice.cancel` and a reason. | Status → `cancelled` (the number is kept, never reused). Stock reversed (`sale_cancel` at original cost), ledger reversed, allocated payments become unallocated customer credit or are refunded (the user chooses). |
| **Sales return** | Up to the qty sold minus qty already returned, per line | Stock IN for resaleable lines (and IN+damage for damaged ones). Creates a **credit note** settled as *adjust* (reduces due), *refund* (money out) or *credit* (kept for next purchase). |
| **Credit note without return** | Price correction or post-sale discount | Reduces the receivable. Output tax is reduced proportionally. |

Issued invoices are **never deleted or edited**. Correcting one means cancel and re-issue (within the period), or a credit note.

### 3.6 Printing

- **A4** and **thermal (58 mm / 80 mm)** templates are HTML/CSS with `@page` sizes. They print from the browser's print dialog (works with any installed printer driver) and are laid out to the GST invoice-content rules: GSTIN, HSN, tax breakup, place of supply.
- **PDF download**: generated on the server with PDFsharp/MigraDoc (MIT), from the same layout data.
- **Mobile**: `expo-print` for system printing and PDF share. Direct Bluetooth ESC/POS thermal printing is a Phase 9 spike: library licences need vetting (see 08).
- An optional "print automatically after save" and a "reprint last invoice" shortcut.

### 3.7 Billing screen speed targets

- Product search returns in **under 150 ms** on the server (indexed `pg_trgm` + barcode lookup). The web app also keeps a **local product cache** (the TanStack Query cache, filled on billing-screen load and refreshed incrementally by `sync_version`), so search is mostly instant and offline-tolerant.
- Keyboard flow: `F2` search, `Enter` add, `+`/`−` qty, `F4` customer, `F6` discount, `F8` payment, `F12` / `Ctrl+Enter` save and print, `Esc` clear.
- A USB/Bluetooth barcode scanner acts as a keyboard: input that ends in Enter within 50 ms is treated as a scan.
