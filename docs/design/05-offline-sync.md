# 05 · Mobile Offline Synchronization Architecture

Status: **Built in Phase 9 part B** · Covers item 11 of the First Task. ADR 0013 lists where the build differs from this design.

## 1. Principles

1. **The server is the system of record.** The device holds a *read cache* of masters plus an *outbox* of operations it created.
2. Offline operations are **commands, not row copies**. The device sends "create invoice with these lines", and the server replays it through **the same `CreateInvoiceHandler`** used online, so every business rule applies.
3. Every operation has a device-generated `client_transaction_id` (UUID v7). It is the **idempotency key** and is unique in the database. Sending it twice can never create two invoices.
4. **Nothing is silently overwritten or dropped.** Every push operation ends in one of these states: `applied`, `duplicate` (already applied, original result returned), `conflict` (needs a human), or `rejected` (invalid, with the reason). Each is visible on the device and on the web.
5. Offline is a tenant feature (`OFFLINE_BILLING`) and is limited to the operations listed below.

## 2. What works offline

| Allowed offline | Not offline (online only) |
|---|---|
| Sign in again with a PIN or biometrics (within the offline grace period) | First sign-in on a device, password change |
| Browse products, prices, barcodes, last synced stock | Purchases, GRNs, stock adjustments, transfers |
| Create sales invoices (cash/UPI/card/credit) | Invoice cancellation, returns, credit notes |
| Record customer payments | Reports beyond the device's own day summary |
| Create a new customer | User, settings and feature management |

## 3. Device-side design (Expo + SQLite)

```
SQLite (expo-sqlite, via Drizzle ORM)
├─ cache_products, cache_product_units, cache_barcodes, cache_categories, cache_units
├─ cache_stock (warehouse, product, batch, qty, as_of_version)
├─ cache_customers, cache_payment_methods, cache_settings, cache_context (features, permissions)
├─ sync_state (entity → last_sync_version, last_pull_at)
├─ outbox (client_transaction_id PK, device_sequence, operation, payload_json, status,
│          attempts, last_error, created_at, server_result_json)
└─ local_invoices (for reprint and "today" list; linked to outbox row)
```

- **Device registration**: on first online sign-in the app calls `POST /sync/devices`. It receives a `device_id` and its own **offline invoice series** (e.g. `M01`), and the server creates that device's `document_sequences` row for the fiscal year (see §6). Only that device ever uses that series.
- **Local numbering**: each offline invoice takes the next number from the device's block (e.g. `M01/26-27/0042`), prints it, and stores it in the payload. The server **keeps that number**, because it is already on the customer's paper bill.
- **Local stock** is decremented optimistically after each offline sale, so staff can see what is probably left. It is labelled *"as of <last sync time>"*.
- **Secrets**: refresh token and offline PIN hash in `expo-secure-store`. SQLite data is not secret-grade, so no tokens or passwords are stored there. Full-database encryption (SQLCipher) is optional later.

## 4. Sync protocol

### 4.1 Pull (server → device), incremental

```
GET /api/v1/sync/pull?since=<sync_version>&limit=1000
→ { changes: { products:[…], productUnits:[…], barcodes:[…], stock:[…], customers:[…],
               paymentMethods:[…], deleted:[{entity,id}] },
    nextSince: <max sync_version returned>, hasMore: bool, context: { features, permissions, version } }
```

- `sync_version` comes from one global sequence stamped by a trigger on every insert or update, so "everything after N" is reliable, unlike timestamps under clock skew.
- Soft-deleted or archived rows arrive as tombstones. Stock is pulled for the user's allowed branches only.
- The first sync downloads everything, page by page. Later syncs download only what changed.

### 4.2 Push (device → server), ordered, per operation

```
POST /api/v1/sync/push
{ deviceId, operations: [
   { clientTransactionId, deviceSequence, operation: "sales_invoice.create",
     deviceCreatedAt, payloadHash, payload: { …invoice incl. invoiceNo, lines, payments… } },
   { clientTransactionId, deviceSequence, operation: "sales_payment.create", payload: {…} } ] }
→ { results: [ { clientTransactionId, status: "applied", serverId, warnings:[…] },
               { clientTransactionId, status: "conflict", conflict:{ type:"insufficient_stock", … } } ] }
```

Server processing for each operation, in `deviceSequence` order and **each in its own transaction**:

```mermaid
flowchart TD
  A[Receive op] --> B{sync_transactions row exists<br/>for client_transaction_id?}
  B -- yes, same payload_hash --> D[Return stored result as DUPLICATE]
  B -- yes, different hash --> R1[REJECT: id reuse with different content]
  B -- no --> C[INSERT sync_transactions status=received]
  C --> E{Device active, user active,<br/>features & permissions OK<br/>as of deviceCreatedAt?}
  E -- no --> R2[REJECT or CONFLICT with reason]
  E -- yes --> F[Run the normal use-case handler<br/>same validation as online]
  F -- ok --> G[status=applied, store result]
  F -- business conflict --> H[status=conflict, store details,<br/>notify managers]
  F -- validation error --> R3[status=rejected, store reason]
```

- An operation that depends on a conflicted or rejected one (e.g. a payment for an invoice in conflict) is put in **conflict too**, with `blocked_by`. Payments are never applied to a missing invoice.
- The device marks outbox rows from the results. It retries network failures with exponential backoff (5 s → 15 min cap) and never retries `rejected` rows automatically.
- Each push run writes a `sync_logs` row. A failed run creates a `sync_failed` notification for the device's user and for managers.

### 4.3 When sync runs

On app start, when connectivity returns (`@react-native-community/netinfo`), after each offline sale if online, every 2 minutes while in the foreground, and in the background via `expo-background-task`. The OS decides background timing, so the foreground triggers are the main ones. A **Sync status** badge (Synced · Pending 3 · Conflicts 1 · Offline) is always visible on the billing screen.

## 5. Conflict detection and resolution

| Conflict | Detection on server | Default handling | Resolution options (web: *Sync conflicts* screen; manager) |
|---|---|---|---|
| **Insufficient stock** (sold offline what the server says isn't there) | Stock posting finds available < qty | If tenant setting `offline_allow_negative_stock = true` (**proposed default when Offline Billing is on**): apply, let stock go negative, raise an *offline stock conflict* notification. Otherwise hold as `conflict`. | Accept (post with negative stock, then investigate or count) · change warehouse/batch · cancel with a credit note (customer is contacted) |
| **Price changed** since the device synced | Line price ≠ current price | **Apply with the offline price**, because that is what the customer paid, plus a warning. A conflict only if below `min_selling_price` and the user lacked override permission at the time. | Accept · cancel and re-issue |
| **Product archived / deleted** | Product status | Apply (the sale happened), plus a warning | Accept |
| **Customer credit limit exceeded** | Credit check | Conflict | Accept (manager override) · convert to paid if collected |
| **Feature or permission revoked** since the op was created | Gates evaluated **as of `deviceCreatedAt`** using feature history | Before the revoke time: apply with a warning. After: conflict. | Accept · reject |
| **Device revoked** | `devices.revoked_at` | Ops created before revocation: conflict. After: rejected. | Accept · reject |
| **Duplicate invoice number** (e.g. after an app reinstall) | Unique `(tenant, fiscal_year, invoice_no)` | Conflict | Re-number (audited, the original number is kept in notes) |

Resolutions are recorded on `sync_transactions` (`resolved_by`, `resolution`, notes) and in the audit log. **The server never edits a device's financial data on its own.** Every change to an offline document is a human decision on record.

## 6. Offline invoice numbering

GST law needs invoice numbers that are **unique per fiscal year, at most 16 characters, and consecutive within a series**. A single server-side series cannot be used offline, so:

- Each registered device gets its **own series** (`<device code>/<FY>/<n>`, e.g. `M01/26-27/0042`, 14 chars). GST allows multiple series.
- Numbers are consecutive *within* the device series. If the app is reinstalled, the device re-registers and gets a new series code, so numbers are not reused.
- Online invoices from the web keep using branch series (`MUM/26-27/0001`).

## 7. Offline authentication policy

- Offline unlock is allowed only if the user signed in online on this device within the **offline grace period** (tenant setting, default 72 hours) and the cached tenant status was active.
- Unlock is by a **6-digit PIN** or **biometrics** (`expo-local-authentication`). The PIN is set at online sign-in and stored as a salted hash in SecureStore. Five wrong PINs wipe the cached session, and the user must then sign in online.
- When the device is online again, the refresh token is used. If the server has revoked the session, the app **still pushes the outbox first** (the user's past offline work is accepted under the rules in §5), then signs out.

## 8. Tests (Phase 9)

- Offline invoice creates an outbox row; replaying the same push twice gives one invoice (`duplicate` on the second).
- Same `client_transaction_id` with a different payload is rejected.
- Insufficient stock with each setting value gives the expected conflict or negative-stock outcome, and both are visible on the web.
- A payment depending on a conflicted invoice is blocked, not applied.
- Network drop mid-push, then retry: no duplicates, results complete.
- Clock skew (device time in the future or past) does not change `sync_version` ordering or business-day assignment: the server records both device time and receipt time.
