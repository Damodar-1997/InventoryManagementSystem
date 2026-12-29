# 11. Several phones in one phone-only shop: live over Wi-Fi, or synced later

**Status:** Accepted 2026-12-29 from the owner's answers; being built. Not yet tried on real phones.
**Decision record:** [ADR 0021](../adr/0021-phone-to-phone-sync.md). **Builds on:** [design 10](10-phone-only-mode.md).

## 1. Why

A phone-only shop was one phone (design 10 §6). The owner wants one **owner phone** and several **staff phones** per
shop, still with no server and no running cost. Two ways, each switched on per shop by the app owner (host) as a
feature:

| Feature | Name on the host's switches | What it does |
|---|---|---|
| `PHONE_LIVE` | More phones: live over Wi-Fi | Staff phones work **on the owner's phone's data, live**, over the shop Wi-Fi or the owner's hotspot. No copy on the staff phone. |
| `PHONE_SYNC` | More phones: work alone, sync later | Staff phones keep **their own copy**, work all day without any connection, and **sync** with the owner's phone when the owner chooses (end of day). |

A shop may have both: for example the counter phone live, and a phone used at a market stall synced in the evening.

The owner's answers (2026-12-29):

| Question | Answer |
|---|---|
| Phones per shop | One owner phone and **several** staff phones (the host sets how many) |
| Live mode | Yes, as a feature |
| Sync: how | **Both**: directly over Wi-Fi or hotspot, and as a file (Quick Share, WhatsApp) |
| Staff add customers | **Yes** |
| Staff add products | **Yes, but only after the owner approves; they cannot be sold before** |
| Staff cancel bills | **Only bills made on their phone**; the owner's phone can cancel any bill |
| Dues on staff phones | **Only the bills made on that phone**; the owner sees all dues |

## 2. The shape: the owner's phone is the main phone

```
 live phone L1  ──(each request, live)──┐
 live phone L2  ──(each request, live)──┤
                                        ├──  owner's main phone: the shop's data, backups, licence check-in, reports
 sync phone S01 ──(sync, end of day)────┤
 sync phone S02 ──(sync, end of day)────┘
```

- The owner's phone (the one activated with the activation code, design 10) is the **main phone**. It holds the full
  copy. Backups, the licence check-in and the full reports are there.
- Staff phones talk only to the main phone, never to each other.
- Any user may sign in on any phone of the shop. What a phone may change depends on the **phone** (§6) as well as the
  user's permissions.

## 3. Adding and removing a staff phone

**Adding (once per phone):**
1. Main phone: **More → Phones → Add a phone**. Choose **Live over Wi-Fi** or **Work alone, sync later** (only the
   switched-on features show). Type a name ("Counter 2").
2. Main phone shows a **QR code** (valid 10 minutes) and, under it, **Send as a file instead**.
3. New phone: **No server? Use on this phone only → Join a shop (staff phone)** → **Scan the owner's phone**, or
   **Open a phone file** and type the code shown on the owner's phone.
4. The new phone receives its **phone key** and, for a sync phone, a full copy of the shop: users, roles, products,
   pictures, customers, stock, settings, and the licence.
5. Staff sign in with their usual user name and password.

**Phone key:** 32 random bytes, different for each phone, made by the main phone and kept in the phone's secure
storage. Every message and file between that phone and the main phone is locked with it (XChaCha20-Poly1305). Removing
a phone means the main phone no longer accepts its key.

**Sync phones get a phone series** `S01`, `S02`, … (never reused), for their bill numbers (§5.3). Live phones need none:
their bills are made on the main phone.

**How many:** the host sets **Phones allowed** per shop (default 1 = only the main phone). The main phone refuses to add
a phone beyond it.

**Removing:** main phone → **Phones** → the phone → **Remove**. A removed phone is refused from then on. A sync phone's
bills that were never synced are lost; the app says so first.

## 4. Live phones (`PHONE_LIVE`)

- The live phone has **no shop data of its own**. Every screen's request (the same `/api/v1/...` requests the server
  mode makes, design 10 §4.8) is sent to the main phone, which answers with its shop engine and the signed-in person's
  permissions. So stock and bill numbers are always exact: there is only one database.
- **Signing in** is checked by the main phone (the same password rules, design 10 §4.3). The main phone gives the live
  phone a session token, kept only in memory on both phones.
- Pictures are fetched from the main phone when shown, and kept in the live phone's cache.
- **The main phone must be on, with the shop app open, on the same Wi-Fi (or with its hotspot on).** Android pauses apps
  in the background, so the owner's phone should stay on the shop app (on a charger at the counter is best).
- If the main phone's Wi-Fi address changes, the live phone shows **Can't reach the owner's phone**, with **Scan
  again** (the Phones page on the main phone shows the QR code with the current address).

## 5. Sync phones (`PHONE_SYNC`)

### 5.1 What travels

A sync is both ways in one go. The sync phone sends what it has that the main phone has not seen; the main phone
answers with what the sync phone has not seen.

| Sync phone → main phone | Main phone → sync phone |
|---|---|
| Its bills (and cancellations), payments, stock records, stock movements, customer ledger entries | Products, prices, barcodes, pictures, categories, units, payment methods |
| New and changed customers | Users, roles, permissions, password changes |
| New products waiting for approval | Shop settings, business and GST details |
| Password changes made on it | Customers, and every phone's ledger entries (for credit limits) |
| | Every phone's stock movements (so stock is right) |
| | Its own bills and payments, as changed on the main phone (a cancellation by the owner) |
| | The licence list and the main phone's last check-in (§7) |

Nothing is ever deleted by a sync, and running the same sync twice changes nothing.

### 5.2 How the data is merged

- **Facts** (stock movements, ledger entries, stock records) are only ever added. Each has a UUID v7 id made where it
  happened, so merging = adding the ones missing.
- **Records** (products, categories, customers, users with their roles and permissions, roles, settings, bills,
  payments) are changed in place. Each change is stamped with its time; merging keeps the **newest**.
- **The change log.** SQLite triggers on every synced table write the row's key, the time and where the change came
  from into `sync_log` (and the newest time per row into `row_versions`). No engine code has to remember to log.
  Each side remembers, for the other, the last log number it has received, so a sync sends only what is new.
- **Worked out again after every merge:** stock and average cost from all stock movements (in time order, the same
  weighted average as the engine), and each customer's balance from all ledger entries. They are never copied as
  numbers, so no sale is lost.

### 5.3 Bill numbers

GST needs numbers unique per financial year, at most 16 characters, consecutive within a series. Each sync phone has its
own series, the same shape as the server's offline phones (design 05 §6):

| Phone | Bill | Receipt | Stock record |
|---|---|---|---|
| Main phone and live phones | `INV/26-27/0001` | `RCT/26-27/0001` | `ADJ/26-27/0001` |
| Sync phone S01 | `S01/26-27/0001` | `S01R/26-27/0001` | `S01A/26-27/0001` |

### 5.4 Between syncs

- Two phones can sell the same last piece. After the sync stock shows below zero; the sync report lists those
  products, and the owner corrects them with **Record stock**.
- Credit limits are checked with what the phone knows; a customer could pass the limit by buying on two phones. The
  report lists customers over their limit.
- Money paid on a sync phone is set against that phone's bills; anything left stays as the customer's advance (it is
  used on the next bill or payment, as today).

### 5.5 Two ways to carry a sync

Both carry the same **sync package**: JSON with the phone id, the log entries and the "last received" numbers, locked
with the phone key.

1. **Directly over Wi-Fi or hotspot.** Sync phone: **More → Sync with owner's phone → Sync now**. It uses the main phone's
   last address; if that fails, **Scan the owner's phone** (Phones page QR code). Needs the TCP add-on (§10).
2. **As a file.** Sync phone: **Send as a file** makes `sync-S01-2026-12-29.imssync` and opens the share box (Quick Share
   works without internet; WhatsApp works from anywhere). Main phone: opens the file (**Phones → Open a sync file**),
   merges it and makes a reply file, sent back the same way. Sync phone: **Open the reply file**.

## 6. What each phone may do

| | Main phone | Live phone | Sync phone |
|---|---|---|---|
| Bills, payments, stock records | Yes | Yes | Yes |
| Cancel a bill | Any bill | Only bills made on that phone | Only bills made on that phone |
| See bills, dues, sales, dashboard | All phones | Only that phone's bills | Only that phone's bills |
| Add and change customers | Yes | Yes | Yes |
| Add a product | Yes | Waiting for approval | Waiting for approval |
| Change prices, GST, product status, pictures | Yes | No | No |
| Categories, users, roles, settings, backup | Yes | No | No |
| Reports | All phones | That phone | That phone |
| Own password | Yes | Yes | Yes |

The user's own permissions still apply on top.

**New products from staff phones.** A product added on a live or sync phone is saved as **Waiting for the owner**: it is
not sold anywhere and has a temporary code (`S01-0001`, or `NEW-0001` from a live phone). On the main phone,
**Phones → New products** lists them with **Approve** (it gets a normal SKU like `P00042`, is switched on, and reaches
every phone) or **Reject** (it stays switched off; nothing is deleted). A sync phone learns the decision at its next sync;
a live phone sees it at once.

## 7. The licence with several phones

- The licence entry (design 10 §3.3) gets **`phonesAllowed`** (1 to 20, default 1; older apps ignore it). The host sets
  it on the shop's page.
- The two features travel in the entry's `features`, like the others. They are phone-only features: the server's
  catalogue does not have them (`PHONE_FEATURES` in `@ims/shared/licence`).
- The **main phone** checks in as before.
- A **sync phone** receives the activation code when it joins, so it can check in by itself when it has internet. Its
  licence is decided with the main phone's phone code. At each sync it also takes the main phone's licence memory (its
  last check-in time and what it learnt from the host's list), when that is newer than its own. It comes over the
  sealed link or inside the sealed sync file, so only the main phone can send it; a file can also be checked by the
  activation code later, at the sync phone's own next check-in. If the host switches
  `PHONE_SYNC` off, sync phones become view only; their unsynced bills can still be synced, so nothing is lost.
- A **live phone** has no licence of its own: the main phone answers with its own licence state, and refuses live
  phones when `PHONE_LIVE` is off.

## 8. Reminders and the sync report

- Sync phone, Home: **"Not synced for 2 days. Sync with the owner's phone."**
- Main phone, **Phones**: each phone with its kind and its last sync or last request.
- After a sync, both phones show: bills and payments received, products that went below zero, customers over their
  credit limit, new products waiting for approval.

## 9. Security

- Messages and files are locked with the phone's own key; a message older than 10 minutes is refused, and so is a
  removed phone.
- The pairing QR code and the pairing file code are single use and expire after 10 minutes.
- The listener on the main phone runs only while the shop app is open and one of the two features is on, on a fixed port
  (47615) of the local network.

## 10. Dependencies

- `react-native-tcp-socket` 6.4.5 (MIT; depends on `buffer` and `eventemitter3`, both MIT): TCP on Android for live
  phones and direct sync. Native code, so the APK must be built again; it is not in Expo Go. Without it the app still
  works, and sync by file still works; the screens say "This needs the new app".
- Already in the app: `expo-camera` (QR scanning), the app's own QR drawing, `expo-network` (the phone's Wi-Fi
  address), `@noble/ciphers` and `@noble/hashes`, `expo-sharing` and `expo-file-system` (files).

## 11. Limits

- Live phones stop working when the main phone is off, asleep in the background, or not on the same network.
- Changes on the main phone reach a sync phone only at its next sync.
- A lost sync phone loses the bills it never synced.
- Two phones changing the same customer between syncs: the later change wins (by each phone's clock).
- Moving a multi-phone shop to a server later stays possible: the sync series match the server's device series, and
  every row keeps its UUID v7 id.
