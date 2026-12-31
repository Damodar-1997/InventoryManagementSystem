# ADR 0027: Automatic shop backup on Google Drive

**Status:** Accepted (2026-12-30). Built; not yet tried on real phones. Needs the Google sign-in key (below).
**Design:** [docs/design/10-phone-only-mode.md §4.7](../design/10-phone-only-mode.md).
**Builds on:** [ADR 0020](0020-phone-only-mode-and-licence.md) (phone-only mode), design 10 §4.7 (the locked backup file).

## Context

A phone-only shop keeps everything on the owner's phone. Its only backup was a locked file the owner had to make and
share by hand (Backup → Make backup and share it). Owners forget; a lost phone or an app removed by mistake then loses
the shop. The owner asked for a backup that happens by itself, without a server (the shop app has none on purpose)
and at no cost.

Ways to do it:

1. **A backup at the moment the app is removed.** No app code runs at uninstall: not possible.
2. **Keep the data in the cloud instead of the phone.** The shop must keep working with no internet: no.
3. **Telegram, e-mail or WhatsApp to yourself.** Needs a bot or paid sender, file limits, and restore by hand.
4. **The owner's own Google Drive**, free (15 GB), on every Android phone, written by the app with the owner's own
   Google sign-in. The phone stays the working copy; Drive gets a locked copy.

## Decision

Option 4.

- **Who:** only the owner (Tenant Admin), on the owner's main phone (not a staff sync phone). Staff never need Google.
- **Sign-in:** Google sign-in in the phone's browser (`expo-auth-session`, OAuth 2.0 with PKCE, an Android OAuth
  client for the package `com.sims.inventory` and the APK's signing SHA-1; no client secret). Scope **`drive.file`**:
  the app sees only the files it made, never the rest of the owner's Drive (a non-sensitive scope, so no Google
  review). Only the refresh token is kept, in SecureStore (`ims.shop.drive.refresh`).
- **What:** the same backup as the file (`ims-shop-backup` version 1, every table), locked on the phone with the
  backup password (`lockWithPassword`) before it leaves the phone. Google never sees it open. Product pictures are not
  in the file: each goes **once** as its own file (folder "SIMS backups / Product pictures"), and the file lists their
  ids (`drivePictures`). The pictures are not locked (product photos, in the owner's private Drive).
- **Files:** folder "SIMS backups"; one file per day, `shop-backup-<code>-<day>.imsbackup`, replaced at each copy that
  day. The newest **N days** are kept (3, 7, 14 or 30; 7 at first); older ones are deleted when a new day starts. The
  files are found by `appProperties` (`sims`, `shop`, `day`), not by name. A day file deleted in Drive is made again.
  The file is the same format as the shared backup, so a file downloaded from Drive can also be restored with
  "Choose the backup file" (without its pictures).
- **When** (the owner chooses on the Backup screen):
  - **Back up after a change:** 1, 5, 15, 30 minutes, 1 hour, or only when the owner taps **Back up now**
    (1 minute at first). While the app is open a check runs every minute: one cheap read of a change mark, the
    `sqlite_sequence` of the change log (bills, products, customers, stock…; it only counts up) and the audit log's
    last row. The first check that sees a new mark starts the wait; when the chosen time has passed, one copy is
    made with everything. Many bills in that time are one copy, not one each.
  - When the app goes to the background, a waiting change is copied at once.
  - While the app is closed, an `expo-background-task` task (at most every 15 minutes, or the chosen time if longer;
    the phone decides, later with battery saver).
  - **Use mobile data:** yes, or only on Wi-Fi (`expo-network`).
  - The settings and the state (`driveBackup`, `driveState` in meta) belong to this phone: they are not in backups
    and are kept on restore.
- **The backup password** is kept in SecureStore (`ims.shop.drive.password`) so copies need no typing. The first
  connect sets it as the shop's backup password; later it must match. Changing the backup password changes it too.
- **Failures** (offline, Google refused, waiting for Wi-Fi) never stop the shop: the reason is shown on the Backup
  screen, and the copy is tried again after the chosen time (at least a minute).
- **Restore:** the set-up screen of a new phone → **Restore from Google Drive**: sign in, choose a day's copy (newest
  first), type the backup password, see what it holds, restore. The pictures come back from Drive, and the automatic
  copy is turned on again with the same account and password.
- The app ID changes from `com.example.inventory` to **`com.sims.inventory`** (Google ties the sign-in key to it; the
  example ID could not be used in a store either). Its redirect is `com.sims.inventory:/oauthredirect` (`scheme` in
  `app.json`).

## Google set-up (once, by the app owner)

1. Google Cloud console → a new project → enable **Google Drive API**.
2. **OAuth consent screen** (Google Auth Platform): External, app name "SIMS", the owner's e-mail; add the scope
   `.../auth/drive.file`; then **Publish app** (In production). In "Testing" Google ends every sign-in after 7 days.
3. **Credentials → Create OAuth client ID → Android**: package `com.sims.inventory`, SHA-1 from expo.dev → project →
   Credentials → Android (made by the first EAS build with the new ID). In the client's advanced settings, turn on
   **Enable custom URI scheme**.
4. Put the client ID (`….apps.googleusercontent.com`) in `mobile/app.json → expo.extra.google.androidClientId` and
   build a new APK. Until then the Backup screen says "not ready in this app version".

## Consequences

- An owner who connected once needs to do nothing more; a lost phone loses at most the last minutes.
- A new app ID is a new app for Android: the old app must be removed once (back up its shop first), and EAS makes a
  new signing key whose SHA-1 goes into the Google client.
- Works only in the APK, not in Expo Go (Expo Go cannot receive the `com.sims.inventory:` redirect).
- Each copy sends the whole shop (locked). Fine for a small shop (a few MB at most); a very large shop could later
  send only changes.
- The backup password is the weak point, as with the file: whoever has the Google account and guesses it can open
  the shop's data. Forgetting it means the Drive copies cannot be opened; the phone itself still works.
- Pictures of deleted products stay in Drive; a later clean-up can remove them.
- Step 2 (later): staff phones syncing over the internet through Drive, on a schedule the owner sets.
