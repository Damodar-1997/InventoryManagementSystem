# ADR 0021: Several phones in one phone-only shop: live over Wi-Fi, or synced later

**Status:** Accepted (2026-12-29). Being built; not yet tried on real phones.
**Design:** [docs/design/11-phone-sync.md](../design/11-phone-sync.md). **Builds on:** [ADR 0020](0020-phone-only-mode-and-licence.md).

## Context

A phone-only shop (ADR 0020) was one phone, with all data on it and no server. The owner wants one owner phone and
several staff phones per shop, still without a server or any running cost, in two ways the host switches on per shop:
staff phones working live on the owner's phone over the shop Wi-Fi, and staff phones working alone all day and syncing
when the owner chooses.

The owner's answers (2026-12-29): several staff phones; both ways, as features; sync directly and by file; staff may
add customers; staff may add products, which cannot be sold until the owner approves them; staff cancel only their own
phone's bills; staff phones see only their own bills and dues, the owner sees everything.

## Decision

1. **Two phone-only features**, `PHONE_LIVE` and `PHONE_SYNC`, kept in `@ims/shared/licence` (`PHONE_FEATURES`), not in
   the server's catalogue, which has no such thing. The licence entry gets `phonesAllowed` (default 1).
2. **A star around the owner's phone.** The activated phone is the main phone with the full copy; staff phones talk
   only to it.
3. **Live phones reuse the local engine over the network.** A live phone's `/api/v1` requests (ADR 0020 decision 8) go
   to the main phone, which runs them through the same engine with the signed-in person's permissions. One database,
   so stock and numbers stay exact.
4. **Sync phones keep a copy and merge.** SQLite triggers write a change log for every synced table; facts are added,
   records keep the newest change; stock and balances are worked out again from movements and ledger entries after
   every merge. Each sync phone has its own bill series (`S01/26-27/0001`), like the server's offline phones.
5. **Every row remembers the phone it was made on** (`phone_id`), so the engine can limit a staff phone to its own
   bills, dues and reports, and to cancelling its own bills.
6. **What a phone may change depends on the phone**: staff phones add bills, payments, stock records and customers;
   products they add wait for the owner's approval and cannot be sold before; prices, users, roles, settings and
   backups are on the main phone only.
7. **One key per phone**, made by the main phone when the phone joins (by QR code over Wi-Fi, or a file opened with a
   one-time code). Every message and file is locked with it (XChaCha20-Poly1305).
8. **Transport**: TCP on the local network with `react-native-tcp-socket` (MIT), short request/answer connections with
   one locked JSON line each way; and files through the share box for sync. Without the add-on (Expo Go, or an old
   APK) the app keeps working and file sync still works.

## Alternatives not taken

- **Every phone syncing with every other phone:** more conflicts and no single full copy for backups and reports.
- **One shared key for the whole shop:** a removed phone would still hold it.
- **Logging changes in the engine code:** easy to forget in one place; triggers catch every write, including restores.
- **A shared Google Drive folder or a free cloud database:** needs accounts and depends on free plans (ADR 0020).
- **Copying stock numbers:** two phones' sales would overwrite each other.
- **Selling a staff product before approval:** the owner chose not to.

## Consequences

- Live phones depend on the owner's phone being on, open on the shop app, and on the same network.
- Between syncs, sync phones do not know each other's sales: stock can go below zero and credit limits can be passed.
  The sync report lists both.
- A lost sync phone loses the bills it never synced; sync phones remind people to sync.
- The engine must take the phone into account (lists, cancelling, products); new engine routes must too.
- Direct sync and live phones need the APK built again; they cannot be tried in Expo Go.
- Moving a multi-phone shop to a server later stays possible: series and UUID v7 ids match the server's model.
