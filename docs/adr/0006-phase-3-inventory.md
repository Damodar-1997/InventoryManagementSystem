# ADR 0006: Phase 3 (inventory): posting, locking, counts and reconciliation

- **Status:** Accepted
- **Date:** 2026-12-26
- **Phase:** 3

## Context

Phase 3 builds stock: a stock ledger and balances, opening stock, stock in and out, adjustments (damage, expiry,
correction), physical counts, the stock card, low and out-of-stock detection, a reconciliation job, and batches with
expiry behind their features (docs/design/07-roadmap.md). The exit criteria are critical test #9 (20 parallel issues
against 10 in stock: exactly 10 succeed, balance 0), ledger = balance invariant tests and negative-stock rule tests.
The model is in docs/design/04-inventory-purchase-sales.md.

## Decision

**One writer.** `IStockPostingService` is the only code that changes `inventory.stock_balances` and the only code that
adds `inventory.stock_transactions`. Purchases, sales and transfers (later phases) post through it inside their own
database transaction, so a document and its stock movements commit together or not at all.

**Locking.** Posting first inserts any missing balance rows (`INSERT … ON CONFLICT DO NOTHING`), then locks every
balance row it touches with `SELECT … FOR UPDATE`, always in the same order (warehouse, product, batch). Two documents
that touch the same products wait for each other instead of deadlocking, and the shortage check reads the locked,
current quantity. Test #9 runs 20 parallel requests through the API.

**Ledger.** Ledger rows are append-only: signed quantity in the base unit, unit cost, `balance_after`, reference to the
document and line. The application role has no `UPDATE`/`DELETE` on the table, and a trigger refuses both for every
role, including the owner role. A cancellation adds reversal rows (`reversal_of_id`, unique) at the original cost.
`occurred_at` is the posting time; the document date is kept on the document.

**Cost.** Weighted average cost per balance row. Receipts re-average; issues leave the average; a reversal of a receipt
takes its value back out at its own cost (never below zero). Quantities have 3 decimals, costs 4.

**Negative stock.** Refused by default with `409 insufficient_stock`, listing each shortage (available and requested).
A business can allow it in Business Settings (`settings.manage`, audited).

**Idempotency.** Each form sends a `requestId`; sending it again returns the document already posted (`200`) instead of
posting twice. A unique index backs this up under concurrency.

**Document numbers.** `sys.document_sequences` holds one counter per business, document type, code and fiscal year
(April–March), advanced with `UPDATE … RETURNING` inside the document's transaction, so numbers have no duplicates and
no gaps from failed posts: ADJ/26-27/0001. The device column planned for offline numbering arrives with Phase 9.

**Physical count.** Starting a count snapshots the book quantity of each line (non-batch products: one line; batch
products: each batch with stock). People enter counts line by line, several at once. Posting moves stock by
counted − book quantity at the start and lists the products that moved while the count was open, so the shelf can be
checked. Lines not counted are left alone.

**Batches.** Batch rules apply while BATCH_TRACKING is on, to batch-tracked products: IN lines name a batch (new numbers
create it), OUT lines choose a batch, the list is first-expiry-first. With EXPIRY on, a new batch of a product that
tracks expiry needs its date. Switching a feature off keeps every batch and balance; the stock stays readable.

**Low and out of stock** are computed from available stock and the product's minimum. Notifications for them are
Phase 7, with the notification module.

**Reconciliation** is a hosted service (`Inventory:Reconciliation`, every 24 hours, off in tests) that checks, for each
business, that every balance equals the sum of its ledger rows, and logs any difference as critical. The same check is
on demand at `GET /api/v1/inventory/reconciliation`. Quartz.NET is not needed for one daily job; it stays an option for
Phase 7.

**Product changes.** Once stock is recorded, the base unit cannot change, and the tracking mode cannot change while
stock is held: either would reinterpret the ledger.

## Consequences

- Stock can only change through documents that leave a ledger trail; there is no "edit stock" screen.
- Every later module (purchases, sales, transfers, offline sync) reuses the same posting service and locking order.
- Stock transfers between warehouses are a later phase (STOCK_TRANSFER feature); the movement types already exist.
