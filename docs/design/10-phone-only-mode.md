# 10. Phone-only mode and the licence list

**Status:** Written 2026-12-28 from the owner's answers. Stage 1 committed; stages 2–5 built 2026-12-29 (§4.7, §4.8),
waiting for the owner's test.
**Decision record:** [ADR 0020](../adr/0020-phone-only-mode-and-licence.md).

## 1. Why

The owner wants an app that costs nothing to run. A server and a database cost money every month. So the phone app
gets a second way of working:

| | Server mode (today) | Phone-only mode (new) |
|---|---|---|
| Where the data lives | PostgreSQL on the server | SQLite on the shop's one phone |
| Sign-in and permissions | Checked by the server | Checked by the phone |
| Website, several phones | Yes | No |
| Running cost | A server | Nothing |
| Who switches it on or off | Super Admin, on the server | The app owner ("host"), through the licence list |

One Android app holds both. The app owner decides which one a shop gets: a shop with an **activation code** runs
phone-only; without a code the app signs in to a server as it does today. Server mode does not change.

## 2. The three kinds of phone

On first start the phone is "new". It then becomes one of:

1. **Server phone:** signs in to the server. Exactly today's app.
2. **Shop phone (phone-only):** one shop, its own data, its own users.
3. **Host phone:** the app owner's own phone. It holds the shops, the plans and the signing key, and publishes the
   licence list. It has no shop data.

A phone stays what it became. Changing it needs a reinstall (shop data is moved with a backup).

## 3. The licence list

### 3.1 Where it lives

A **secret GitHub gist** owned by the app owner, with one file, `licences.json`.

- A secret gist is not listed or searchable. Anyone who has its link can read it, so the list is made safe to read:
  every shop's part is **locked (encrypted)** with that shop's activation code, and the whole list is **signed**.
- Shop phones read it with `GET https://api.github.com/gists/{id}` and no key. The API, not the cached raw link,
  always gives the newest version. Without a key GitHub allows 60 reads per hour per internet connection, far more
  than a phone needs.
- The host phone writes it with `PATCH /gists/{id}` and the owner's GitHub key. The key may only edit gists, and it
  stays in the host phone's secure storage. It is never in the shop app's code.
- Cost: nothing. No server is run.

### 3.2 What the app must know

Two values are built into the app (`mobile/app.json` → `expo.extra.licence`):

- `publicKey`: the host's public signing key (Ed25519, 32 bytes, hex). Only lists signed with the matching secret
  key are accepted. The public key is not a secret.
- `gistId`: which gist to read.

The host phone makes both when it is set up (§5.1). Until they are in the app, phone-only mode shows "This app version
is not ready for phone-only use." If the secret key is ever lost, a new key pair and a new app version are needed, so
the host backup (§5.6) matters.

### 3.3 Format

```json
{
  "format": 1,
  "sequence": 42,
  "issuedAt": "2026-12-28T10:15:00Z",
  "app": { "latestVersion": "0.2.0", "minimumVersion": "0.1.0", "downloadUrl": "https://…", "note": "…" },
  "shops": { "<lookup id>": "<nonce + locked entry, base64url>" },
  "signature": "<Ed25519 signature, base64url>"
}
```

- **Signature:** over the list's canonical JSON without `signature` (keys sorted, no spaces). A changed byte makes the
  signature fail, and the phone ignores the list.
- **sequence:** goes up by one on every publish. A phone keeps the highest it has accepted and refuses a lower one, so
  an old list (from when a shop was still active) cannot be replayed.
- **Lookup id:** the first 16 bytes of `SHA-256("ims-licence-lookup:" + activation code)`, as hex. A shop finds its
  part without the list showing who it is.
- **Locked entry:** XChaCha20-Poly1305. The key is `HKDF-SHA256(activation code, salt "ims-licence-v1", info
  "entry")`; the lookup id is the associated data, so an entry cannot be moved to another shop. A new random 24-byte
  nonce on every publish.

The entry, once opened:

```json
{
  "shopName": "Sri Balaji Stores",
  "status": "active",
  "phoneCode": "7KQ2-M9XD",
  "checkInDays": 7,
  "activeUntil": "2027-03-31",
  "plan": "STANDARD",
  "features": ["PRODUCTS", "SALES", "…"],
  "resetCodes": [{ "hash": "…", "expiresAt": "2026-12-31T10:00:00Z" }],
  "message": null
}
```

- `features` is the final list for the shop: the plan's features plus or minus the host's switches, with the core
  features always in and the dependency rules kept (the same `FeatureCatalog` rules as the server).
- `activeUntil` is optional (a trial or a paid year). The shop works to the end of that day.
- `resetCodes` holds one-time Owner password reset codes (§4.6), as SHA-256 hashes, valid for 3 days.

### 3.4 Codes

All codes use Crockford base-32 (no I, L, O, U), so they can be read out on the phone.

- **Phone code** (`XXXX-XXXX`, 40 bits): from `SHA-256` of a random id the shop phone makes once and keeps in secure
  storage. Uninstalling the app forgets the id, so a reinstalled phone has a new code.
- **Activation code** (`XXXXX-XXXXX-XXXXX-XXXXX`, 100 bits): made by the host phone for one shop. It is the key to the
  shop's entry, so it is treated like a password.
- **Recovery code** (`XXXX-XXXX-XXXX-XXXX`, 80 bits): shown once when a shop is set up (§4.6).
- **Reset code** (`XXXXX-XXXXX`, 50 bits): made by the host for one Owner password reset.

## 4. The shop phone

### 4.1 Activating

1. The host adds the shop with just its name (§5.2) and shares the **activation code** (WhatsApp).
2. The shop installs the app, taps **Use on this phone only** and types the code. The phone reads the list (internet
   needed this once), finds its entry, checks the phone code if the entry has one, and goes on to set-up.

The phone code is optional ([ADR 0025](../adr/0025-one-activation-code.md)): an entry without one works on any phone
with the activation code. The start screen still shows the phone's code below the activation field, "only if the app
owner asks for it", and so does More → Licence, for an app owner who locks the shop to one phone.

### 4.2 Set-up

On the phone, once: the business (name, legal name, GSTIN, GST scheme, state, address, phone), then the Owner's
account (full name, user name, password), then the **recovery code** to write down. The phone makes the business, one
branch and one warehouse, the six built-in roles and the Owner, with UUID v7 ids (§7).

### 4.3 Sign-in and permissions

- Users, roles and permissions live in the shop's own SQLite database (`ims-shop.db`). Passwords are saved only as a
  slow hash with a random 16-byte salt, its settings stored with it, so they can be raised later. Five wrong passwords
  lock that user for 5 minutes.
- **The hash (ADR 0023):** PBKDF2-HMAC-SHA256, 310 000 rounds, done by the phone's own crypto (the local Expo module
  `mobile/modules/fast-kdf`), well under a second. It is checked against known answers at start-up before it is used.
  Without it (Expo Go) the older **scrypt** (N = 2¹⁴, r = 8, p = 1) in JavaScript is used, which takes 10+ seconds on
  a phone. A scrypt hash is saved again as PBKDF2 at the next sign-in; the host password and backup password the same.
  Locked files (backup, package, staff join) use the same key with the header `IMSLOCK2`; `IMSLOCK1` files still open.
- Permissions are worked out on the phone with the same rules as the server (`EffectivePermissions`):
  `(role permissions ∪ the user's grants) − the user's denials`, keeping only permissions whose feature is in the
  licence's `features`. The catalogue of features, permissions, roles and plans is shared with the server through
  `packages/shared/src/catalog.json`; a server test fails if they differ.
- Server-only features and permissions are never given on a shop phone: mobile devices, offline billing and sync, two-
  factor, several branches or warehouses and transfers. The phone **is** the shop.
- The user stays signed in until they sign out, as in server mode.

### 4.4 Checking in

The phone reads the list in the **background**. It never makes the user wait, except when the check-in period has
already run out.

- When: on start, when the internet comes back, every 3 hours while the app is open, and on **Check now**.
- A read counts as a check-in only when the list's signature is right, its sequence is not lower than the last one
  accepted, and the shop's entry opens with the activation code.
- The phone keeps: the last entry, the time of the last check-in, the highest sequence, and the latest time it has
  ever seen on its clock.

### 4.5 When the phone stops

It works out its state each time it is opened and every minute while open:

| Reason | When |
|---|---|
| Switched off | The entry says `inactive`. |
| End date passed | Today is after `activeUntil`. |
| Check-in needed | More than `checkInDays` since the last check-in. |
| Moved to another phone | The entry's phone code is not this phone's. |
| Clock moved back | The phone's time is more than 10 minutes before the latest time it has seen. |
| Update required | The app is older than `minimumVersion`. |
| Not found | The list has no entry for this code (removed by the host). |

**Stopped** means view and backup only: the shop can open the app, see everything and save a backup; it cannot make
bills or change stock, products, customers, users or settings. This is done in one place: a stopped phone keeps only
the permissions that look (`*.view`, reports, dashboard). The local data layer also checks the state before every
change. Nothing is ever deleted. The next good check-in starts it again by itself.

Warnings, as a banner: the check-in deadline is within 2 days; the end date is within 7 days; a new version is ready.

### 4.6 A forgotten password

- **Staff:** the Owner sets a new temporary password on the Users page.
- **Owner, with the recovery code:** works offline. The code allows one new password, and the phone shows a new
  recovery code.
- **Owner, without it:** the host makes a **reset code** (§5.2) and sends it on WhatsApp. The phone checks it against
  the list, so it needs internet once. Each code works once and expires after 3 days.

### 4.7 Backup (stage 5)

**Make backup and share it** writes all the shop's data into one file locked with the **backup password** (scrypt +
XChaCha20-Poly1305), then opens the phone's share box (WhatsApp, Drive). A reminder appears on Home after 3 days without
a backup. Restoring needs the file, its password and an active licence for this phone. A lost backup password means the
backup cannot be opened: the app says so plainly when the password is set.

As built (`mobile/src/phoneOnly/shop/backup.ts`):

- Only an Owner (`TENANT_ADMIN`) makes or restores a backup. The first backup sets the backup password (its hash is
  kept in `meta`); later backups must use the same one, and it can be changed (old files keep their old password).
- The file `shop-backup-{code}-{date}.imsbackup` holds every table of `ims-shop.db` and the product pictures (base64).
- Restore replaces every table in one exclusive transaction, copying only the columns this app version has (so a
  backup from an older version still opens). This phone's own `meta` keys (licence state, last backup) are kept. Every
  user signs in again.
- A new phone restores from the first set-up screen ("Moving your shop to this phone?") instead of setting up again.

**Automatic copy to Google Drive** ([ADR 0027](../adr/0027-shop-backup-on-google-drive.md), `shop/drive.ts`,
`shop/driveBackup.ts`, `shop/driveTask.ts`): the owner connects their own Google Drive once (Backup screen; Google
sign-in with scope `drive.file`, backup password kept in SecureStore). A while after a change (1, 5, 15, 30 minutes,
1 hour, or only by hand; the owner chooses), when the app goes to the background, and from the phone's background task,
the same locked backup goes to the folder "SIMS backups": one file per day, the newest 3/7/14/30 days kept. Pictures go
once as separate files. Only the owner's main phone does it. A new phone restores it from the set-up screen
(**Restore from Google Drive**), pictures included, and the copy turns on again there.

### 4.7a Export and import package ([ADR 0022](../adr/0022-shop-package.md))

**More → Export or import package** puts the whole shop into one compressed **ZIP** file, and brings such a file back
on the same phone or a new one. Unlike the backup it is for anyone the owner allows, by permission, and the password is
chosen for each file.

- **Who:** two phone-only permissions, `shop.package.export` and `shop.package.import` (`PHONE_PERMISSIONS` in
  `@ims/shared/licence`; administration, no feature). The built-in Owner role has both (new shops at set-up, older
  shops by database version 4). They can be given to other roles or people on **Users and roles** like any other
  permission. Each card on the page, and the menu row, shows only with its permission. A stopped licence keeps
  export (it only reads) and loses import. Staff phones (design 11) never show it: only the owner's phone holds the
  whole shop.
- **File:** `shop-package-{code}-{date}.zip`, a normal ZIP (fflate, MIT) with `manifest.json` (format, version, date,
  shop name), `README.txt`, and `shop-data.locked`: a second ZIP (`about.json`, `tables/<table>.json` deflated,
  `pictures/<id>.jpg` stored) locked with the package password (scrypt + XChaCha20-Poly1305, as the backup), because
  it holds the users' password hashes and the customers' details. Code: `packages/shared/src/licence/shopPackage.ts`
  (tested) and `mobile/src/phoneOnly/shop/shopPackage.ts`.
- **What:** every table the backup has (users, roles, permissions, categories, products, barcodes, stock and its
  ledger, customers and their ledger, bills, payments, numbering, staff phones, audit log) and the product pictures.
- **Import:** choose the file (the app reads the manifest at once), type the password, see what it holds (users,
  products, categories, customers, bills, pictures; a warning if it is another shop), confirm. Everything is replaced in
  one transaction, as a restore; everybody signs in again with the package's passwords. On a new phone, the first
  set-up screen offers the import before anybody exists, as for a backup. Needs an active licence.

### 4.8 The shop's screens (stages 2–5)

The server phone's screens for billing, products, stock, customers, bills and the dashboard are **used as they are**.
They call the same `/api/v1/...` addresses; on a shop phone those calls never leave the phone:

- `mobile/src/localApi.ts` holds a handler. When it is set, `api` in `session.ts` gives it every request instead of
  `fetch`, and `isOnline()` says yes (the phone is the server).
- The **shop engine** (`mobile/src/phoneOnly/shop/engine/`) is that handler. It answers with real `Response` objects and
  the server's error shapes (RFC 9457 problem JSON, the same codes and field names), so the screens show the same
  messages.
- It follows the server's rules: SKUs `P00001`; bill, receipt and adjustment numbers `INV/26-27/0001` per financial year
  (from April); the server's units and payment methods; bill maths from `@ims/shared` (`calculateBill`); price
  override and discount limit permissions; walk-in bills paid in full; credit limits; no stock below zero unless the
  shop allows it; a stock ledger with weighted average cost; customer ledger and payments allocated oldest bill first;
  cancelling only bills of the same month, with stock back and money refunded or kept as credit; the dashboard's
  windows (today, week from Monday, month, financial year).
- Money is kept in paise (whole numbers) and quantities as numbers, as on the server.
- Every request is checked against the signed-in person's permissions (`need()`), so a stopped licence (view only)
  refuses every change in the engine too.
- The shop's own pages, which have no server screen on the phone, call the logic directly: users and roles
  (`admin.ts`, the web's rules: no changes to yourself, the last active Owner and the shop's first Owner stay, you can
  only grant what you hold), shop settings, categories, changing a product, reports for a period, backup and licence.
- Not on a shop phone: more units per product, batches, purchases, quotations, returns, sending bills by the WhatsApp
  Business API or e-mail (the phone's own WhatsApp button still works).

### 4.9 Pictures kept small

Product pictures (and logos) are made small when they are saved, without looking worse:

- **Phone** (`mobile/src/pictures.ts`, both modes): cropped square, at most 1080 px on the longest side (a phone
  screen's width, so a picture shown full width stays sharp), saved as **WebP at quality 0.8**. WebP looks like a JPEG
  in about half the bytes: a product picture is about 60–120 KB instead of 200–300 KB. The file name stays `<id>.jpg`,
  so older backups, packages and phones still work; phones read the bytes, not the name.
- **Older pictures on a shop phone** (`shrinkPictures.ts`): once per phone, each JPEG picture is saved again as WebP,
  at its own size (no resizing, so no loss of sharpness). It is gentle: it starts 20 seconds after sign-in, does one
  picture at a time with a rest between, opens each picture once and frees its memory at once, and stops when the app
  leaves the screen (it carries on later; done pictures are skipped by reading only their first bytes). A picture is
  replaced only when the new one is a quarter or more smaller; the id stays the same, so nothing else changes.

### 4.10 Battery, heat and smoothness

- Repeating timers run only while the app is on the screen (`mobile/src/appActive.ts`): the server sync (2 minutes),
  the licence clock (1 minute), the licence check-in (3 hours) and a live phone's refresh (5 minutes). In the
  background the phone sleeps; a missed turn is made up when the app comes back. (Server mode's background task is
  run by the phone itself, at most every 15 minutes, usually when charging or on Wi-Fi.)
- No wake locks, no location, no background audio; the camera runs only while the scanner is open.
- Product pictures are kept in memory while the app is open (`ProductPicture`), so scrolling does not decode them
  again; long lists use `FlatList`; searches wait 300 ms after the last key.
- The Wi-Fi link searches only each new piece of a message for its end (not all of it again), and lets a quiet
  connection go after 2 minutes. The main phone listens only when Live or Sync phones are switched on.

### 4.11 Storage and app size

- **Nothing temporary is kept** (`mobile/src/storageCleanup.ts`). The full-size photo the camera or gallery leaves in
  the cache (often several MB) is deleted as soon as its small copy is made; a picture copied into the shop is deleted
  from the cache once saved. Thirty seconds after start, while the app is on the screen, files made only to be shared
  (`.imsbackup`, `shop-package-*.zip`, `.imssync`, `.imsjoin`), received pictures and half-written files older than an
  hour are deleted, as are a live phone's copies of pictures not changed for 30 days (fetched again when needed). The
  shop's own pictures and database are never touched.
- **Server mode:** offline bills and changes the server took more than 30 days ago are forgotten on the phone
  (`forgetOldFinished`); waiting, refused and conflicting work stays.
- **App size:** release builds are minified and resources shrunk, only the two ARM kinds of phone are built
  (`armeabi-v7a`, `arm64-v8a`), native libraries are packed compressed, and the QR code uses qrcode-generator
  (about 50 KB) instead of bwip-js (about 2 MB, every kind of barcode). The web app keeps bwip-js for labels.
- **Web** (`web/src/lib/pictures.ts`, `shrinkPicture`): before upload, at most 1280 px (logos and profile pictures
  800 px), WebP at quality 0.85 (PNG or JPEG where the browser cannot make WebP). A picture already small (within the
  size and at most 200 KB) is sent as it is, and the smaller of the two is always sent. A big phone photo (over 2 MB)
  now fits, as it is made small first.
- **Server**: unchanged; it accepts JPEG, PNG and WebP up to 2 MB. Pictures uploaded before stay as they are.

## 5. The host phone

### 5.1 Setting up

Hidden from shops: **App owner** under "Use on this phone only". The host:

1. chooses the host password (scrypt, as above); the fingerprint can open the app after that;
2. lets the phone make the signing key pair (Ed25519; the secret key goes to secure storage);
3. pastes a GitHub key that may only edit gists (fine-grained token, account permission *Gists: read and write*);
4. lets the phone make the secret gist with an empty signed list;
5. copies the **public key** and **gist id** into the app (`mobile/app.json`) for the shops' app version.

Anyone can set up a host phone, but its lists are worthless: shop apps accept only the owner's public key.

### 5.2 Shops

The list shows each shop's name, phone code ("Any phone" when not locked), state and end date. On a shop:

- **Add shop:** name, contact phone, the shop's phone code (optional: empty means any phone, ADR 0025), plan,
  check-in days (default 7, from 1 to 90), optional end date. Saving makes the activation code, shown at the top of
  the shop's page with **Share**.
- **Activate / Deactivate**, **Check-in days**, **End date**, **Plan**, **Features** (on or off on top of the plan,
  with the same dependency rules as the web Plans page; switching off hides the screens and never deletes data).
- **Lock to a phone / move to new phone:** type the phone code. The old phone stops at its next check-in. Clearing
  the code unlocks the shop again.
- **Reset Owner password:** makes a reset code and offers **Share**.
- **Share activation code** again.

Every change is published at once (§5.4). If publishing fails (no internet), the shop is marked **Not published** and
a **Publish now** button stays on the list.

### 5.3 Plans

The same idea as the web Plans page: a name, a description and the features (ticked with the shared `withFeature` /
`withoutFeature` rules). Basic, Standard and Complete are made at set-up from `catalog.json`. Changing a plan updates
every shop on it at the next publish. Server-only features cannot be ticked.

### 5.4 Publishing

1. Read the gist (to learn its current sequence; the host may have reinstalled).
2. Build the list: every shop's entry, locked with its code; the app update notice; sequence = highest + 1.
3. Sign it and `PATCH` the gist.

### 5.5 App updates

The host fills in the newest version, its download link, an optional note, and the minimum version. Shops see "A new
version is ready" with **Download**. Below the minimum, the shop stops (view and backup) until it updates.

### 5.6 Host backup

**Back up host** writes the signing key, the GitHub key, the shops (with their activation codes) and the plans into
one text locked with a backup password, and opens the share box. **Restore host** on a new phone takes it back. Losing
it and the phone together means: a new key pair, a new app version, and new activation codes for every shop.

**Automatic backup to GitHub** ([ADR 0026](../adr/0026-host-backup-on-github.md)): New set-up also asks for a backup
password. The same backup, locked on the phone, is written to the owner's own secret gist `ims-host-backup.txt` (never
the licence gist) after every publish. App owner → **From GitHub** takes the GitHub key and the backup password and
brings the newest copy back, so a removed app or a new phone keeps the same keys: no new APK, no new activation codes.
More shows whether it is on and when the last copy was saved; More → Back up host turns it on or off, changes the
password, or saves a copy now.

### 5.7 The app owner's own shop on the same phone

The app owner may also run a shop on the app owner phone (`mobile/src/phoneOnly/ownerSwitch.tsx`):

- **More → My own shop → Open my shop** on the app owner side, until the shop is activated; after that the **Switch**
  card (§5.8) opens it, also from the app owner password screen, so the shop's staff never need the app owner password.
- Not activated yet: it opens "Use on this phone only", which shows the phone code. The app owner adds the shop under
  **Shops** like any other (the Add shop form has **Use this phone's code (my own shop)**), then types the activation
  code. The shop has its own licence entry, plan and check-ins.
- The way back to the app owner side is the **Switch** card (§5.8), which offers it only when this phone is set up as
  the app owner (`hostIsSetUp()`), so shops never see it. The app owner side still asks for its password.
- The two sides keep their own data (`ims-host.db`, `ims-shop.db`); switching loses nothing.

### 5.8 Switch between the parts of the app on one phone (2026-12-30)

The owner asked for a way back to a sign-in page from the phone-only app, to move between the shop, the app owner side
and the server. `mobile/src/phoneOnly/appSwitch.tsx` shows a **Switch** card with one button per part that is set up
on this phone (`phoneSides.ts`: an activation code saved → shop; `hostIsSetUp()` → app owner; a saved Wi-Fi set-up →
staff phone), never the part that is open, and always **Server sign-in** (unless that is open). With nothing else set up,
the server screens show no card.

- Where: the sign-in page of each part (shop sign-in and set-up, app owner password, staff phone sign-in, server
  sign-in) and **More** of the shop (also the staff phone's), the app owner and the server.
- From the shop's **More** it signs the user out of the shop too, so the shop always opens at its sign-in page. The app
  owner side asks for its password at every opening anyway; the server keeps its own sign-in (and its offline bills).
- Only the mode (`ims.appMode`) changes: every part keeps its own data, nothing is deleted. Setting up a new part
  (activation code, joining a shop, becoming the app owner) stays on "Use on this phone only".

## 6. Limits the owner accepted

- A phone that never goes online cannot hear a change; it stops after its check-in days.
- A skilled person can take the app apart. They can read the gist link, but not the shops' entries, and cannot make
  a list the app accepts. They could change the app itself to skip the check; no app can prevent that without a
  server.
- Replaying a captured list over a fake network counts as a check-in; it cannot bring back an older list, because of
  the sequence.
- One phone per shop. Its data is only as safe as its backups. (Several phones per shop, synced through the owner's
  phone, are in [design 11](11-phone-sync.md).)

## 7. Keeping the move to a server possible

Later, a shop may move to server mode with its data (not built now). So the phone's data follows the server's
shapes: UUID v7 ids, the same codes for roles, permissions and features, one branch and one warehouse with ids, money
as exact decimals, bill numbers in the server's format, stock changes only as ledger rows with history. An upload can
then replay them through the server's normal services, like offline sync does today.

## 8. Stages

| Stage | What | Needs |
|---|---|---|
| 1 | Shared catalogue and licence code; host phone (set-up, shops, plans, features, publish, updates, host backup); shop phone (activation, set-up, sign-in, recovery and reset codes, check-in, stop, banners, Home and More) | this design |
| 2 | Users and roles on the shop phone, like the web pages; business settings | stage 1 |
| 3 | Products and stock on the phone (local engine with a stock ledger) | stage 2 |
| 4 | Billing, customers and payments on the phone (the screens move to a data layer that is either the API or the local engine) | stage 3 |
| 5 | Reports and dashboard on the phone; backup and restore of shop data; backup reminders | stage 4 |
| Later | Move a shop to a server; encrypting the phone's database (SQLCipher, needs a development build); purchases, more units, batches on the phone | |

Stage 1 was committed first; stages 2 to 5 were built together after it (§4.7, §4.8).

## 9. Dependencies

All MIT, no other dependencies, audited, pure JavaScript (they run on Hermes):

- `@noble/curves` (Ed25519 signatures)
- `@noble/hashes` (SHA-256, HKDF, scrypt, PBKDF2 where the phone has no native one)
- Own local Expo module `mobile/modules/fast-kdf` (PBKDF2 with the phone's own crypto; no library, ADR 0023)
- `@noble/ciphers` (XChaCha20-Poly1305)

Random bytes come from `expo-crypto`, which the app already has. React Native's own `Share` opens the share box for
text (codes).

For the shop's backup file (stage 5): `expo-sharing` (MIT, an Expo package) shares a **file**, which React Native's
`Share` cannot do on Android. It adds a config plugin, so the APK must be built again. Files are read and written with
`expo-file-system`, which the app already has.
