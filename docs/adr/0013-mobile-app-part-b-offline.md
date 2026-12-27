# ADR-0013: Mobile app, part B (offline billing and sync)

- **Status:** Accepted
- **Date:** 2026-12-27
- **Deciders:** project owner, Claude

## Context

Part B of Phase 9 lets the phone bill without internet and send the work later (docs/design/05-offline-sync.md). The
owner asked for all of it at once:

- phone registration with a bill series per phone;
- a saved copy of products, stock and customers;
- offline bills, payments and new customers;
- the upload, with duplicate and conflict handling;
- PIN and fingerprint unlock;
- the sync badge and background sync;
- the web screens for phones and sync problems;
- the offline settings.

ADR 0001 had already accepted two choices: offline over-selling is allowed and flagged (on by default), and each
phone has one series (`M01/26-27/0042`).

The master prompt's rules apply in full. Offline work must never be silently overwritten (rule 24). Stock never
changes without history (6). Duplicates are prevented (8). Features and permissions are checked on the server (21).

## Decision

### Server

**Phones.**

- `org.devices`: one row per installation (a random id kept in the phone's secure storage) and its series code `M01`,
  `M02`, ….
- `POST /sync/devices` registers the phone or returns the same one. A switched-off (revoked) phone is refused.
- The phone's next number is kept in `sys.document_sequences` (one row per phone and fiscal year). It moves forward inside the bill's
  transaction, so a reinstall that keeps the id continues after the last bill.
- Bills record `device_id` and `device_created_at`.

**Download** (`GET /sync/pull`, needs `OFFLINE_BILLING` and `sales.offline.create`).

- A trigger stamps `sync_xid` (`pg_current_xact_id()`) on every insert and update of products, product units,
  barcodes, stock balances and customers.
- Deleting a unit or barcode leaves a row in `sys.sync_tombstones`, so the product is sent again. The parent product
  row is not touched, which keeps its `xmin` concurrency token.
- A download run reads up to a horizon: the oldest transaction still running (`pg_snapshot_xmin`). Below it every
  transaction has finished, so a late commit is never skipped. A sequence or a timestamp could not promise that.
- Pages are ordered by (xid, id). The next run starts at the horizon.
- The cursor is opaque. It carries a hash of the user's warehouses, and a change of warehouses starts over
  (`reset`).
- What it sends: products with their sale units and barcodes, available stock per warehouse the user may sell from,
  and customers with their unused credit. Every page also has the billing setup and the offline settings.

**Upload** (`POST /sync/push`, needs `MOBILE_APP` and `mobile.use`).

- Work made before Offline Billing was switched off still arrives, so it is decided on the server, not lost on the
  phone.
- Operations run in the phone's order, each in its own transaction, through the normal `InvoiceService`,
  `PaymentService` and `CustomerService`.
- `sys.sync_transactions` stores each one once, unique on (tenant, client transaction id), with the SHA-256 of its
  payload:
  - the same id with the same content returns the stored result (`duplicate`);
  - the same id with other content is refused (`reused_id`) and not stored.
- Every operation ends `applied`, `conflict` (held for a manager, with a `sync_conflict` notification to holders of
  `sync.conflicts.resolve`) or `rejected` (invalid, with the reason).

**How problems are classified.**

- Conflicts:
  - short stock when the setting does not allow below zero;
  - a credit limit;
  - a price or discount the user may not give;
  - a bill number already used;
  - a feature or permission switched off after the work was made;
  - a phone switched off after the work was made;
  - work for a new customer still waiting (`blocked`).
- Rejected: invalid data, and work made after the phone was switched off.

**Bills made offline.**

- The bill keeps the phone's number and date. Its stock movements are dated when the phone made the sale.
- A price that changed since the download is kept as the phone showed it, with a warning.
- An archived product or an inactive customer is accepted, with a warning.
- With the setting on, stock may go below zero. The sale is posted, with a warning and a notification.

**Payments made offline** go on the customer's account: the server applies them to the oldest bills. They name no
bill, so they never wait on a bill held for a manager.

**Customers made offline** use the id the phone gave them (UUID v7). They have no opening balance or credit limit.

**Manager decisions** (`/sync/conflicts`, web *Offline sync* screen).

- Accept: the operation runs again with the manager's override. Stock may go below zero; the credit, price and
  discount checks are skipped.
- For a bill number already used, accepting gives the next online number, and the phone's number is kept in the
  notes.
- Refuse: nothing is posted.
- Both are kept on the operation (who, when, notes) and in the audit log. The phone shows the decision and the note.
- The server never changes offline work by itself.

**Settings** (`sync.offline`): offline sales may go below zero (default on), and the PIN works for 72 hours
(1 to 720).

### App

- `expo-sqlite` holds the saved copy and the outbox. The outbox rows are marked with the server's answer, never
  deleted.
- Saving a bill tries the server first, with a 12-second limit. When the server cannot be reached, the bill goes to
  the outbox with the same transaction id and the phone's next number. The saved stock and balance change at once.
- Serial-numbered products need the internet.
- Sync runs on start, when the network returns, after each offline save, every 2 minutes while open, and in the
  background (`expo-background-task`, at most every 15 minutes, when the phone allows).
- After a failure it waits 15 seconds, then longer, up to 10 minutes.
- Only the user who made a row sends it. Another user's work waits for that user to sign in, so the server records
  the right person.
- Without internet at start, a PIN of 4 to 6 digits opens the app, or the fingerprint if the user turned it on. This
  works within the grace period after the last online sign-in, with the access saved then.
- The PIN is stored as a salted SHA-256 hash in secure storage. Five wrong PINs end the session.
- When the internet is back, the session is checked again with the server.
- Signing out, or the server ending the session, removes the saved copy and the saved access. The outbox stays, and
  it is sent when that user signs in again.
- A badge at the top of the tabs shows *Offline*, the number waiting to send, or the number to check. **More → Sync**
  lists every row with its result.

### Dependencies

All MIT, and all part of Expo SDK 58:

- `expo-sqlite`, `expo-network`;
- `expo-local-authentication`;
- `expo-background-task`, `expo-task-manager`;
- `expo-crypto`;
- `expo-device` (the phone's model name for the Phones list).

## Where this differs from design 05

- `sync_xid` with a snapshot horizon replaces the single global `sync_version` sequence, which could skip a row
  whose transaction committed late.
- The phone uses plain SQL, not Drizzle. Connectivity comes from `expo-network`, not `@react-native-community/netinfo`.
  Both give fewer dependencies.
- Offline payments are customer-level, so the "payment blocked by a held bill" case cannot happen. A bill or payment
  for a held new customer is blocked instead.
- The PIN is 4 to 6 digits, not exactly 6.
- When the server ends a session, the app does not send the outbox first, because it has no valid token. The rows stay
  on the phone and are sent at the next sign-in of that user.
- No `sync_logs` table and no `sync_failed` notification yet: each operation's own row and the phone's Sync screen
  show the outcome.

## Consequences

- There are 11 new integration tests in `SyncTests`:
  - each phone's series;
  - posted once, and a repeat returns the stored result;
  - an id reused with other content;
  - below zero with the setting on, and a manager accepting with it off;
  - a credit limit refused;
  - a new customer, their bill and a payment together;
  - a bill for a refused new customer held;
  - a number already used, then renumbered;
  - a switched-off phone;
  - work made after Offline Billing was switched off;
  - the download sending only changes, inside one business.
- Gaps in a phone's series are possible: a bill that reached the server online, but whose answer was lost, keeps its
  online number, and the phone's number is not used.
- The app has no automated UI test yet. Part B is checked by the type checker, lint, the Android bundle export and the
  server tests. The first real-device test should cover airplane mode, the PIN and the background task. Background
  tasks do not run in Expo Go.

## Addendum: picture tiles on the phone's Bill tab

The user asked for the phone's billing screen to look like the web counter. The Bill tab now shows the same things as
the web counter: search, scan, category chips and a two-column grid of product pictures. Each tile shows its quantity
on the bill. A blue bar at the bottom opens a separate *Bill* screen, which holds the lines, the customer, the
discount, the totals and *Take payment*.

- Tiles call the same `GET /sales/billing/products?browse=true[&categoryId]` as the web (up to 120 products).
  Without internet they come from the saved copy: the same 120 limit, with the category read from the product's
  saved JSON.
- Pictures are shown with `expo-image` (MIT) using the user's bearer token. The disk cache key includes the picture
  id, so a replaced picture is fetched again, and a picture seen once still shows without internet. Pictures are not
  downloaded ahead with the offline copy, which keeps the first download small. A product with no picture, or whose
  picture cannot load, shows the same initials and colours as the web tile.
