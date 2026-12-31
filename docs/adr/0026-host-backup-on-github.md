# ADR 0026: Automatic host backup on GitHub

**Status:** Accepted (2026-12-30). Built; not yet tried on real phones.
**Design:** [docs/design/10-phone-only-mode.md §5.6](../design/10-phone-only-mode.md).
**Builds on:** [ADR 0020](0020-phone-only-mode-and-licence.md) (phone-only mode and the licence gist).

## Context

The app owner's phone (the host) holds the signing key in SecureStore. Its public key and the licence gist's id are
built into the shops' app (`mobile/app.json → expo.extra.licence`), so that nobody can make their own host and
activate shops for free. The only copy of the signing key was on that phone, plus a backup text the owner had to make
and keep by hand (More → Back up host).

The owner removed the app by mistake before making a backup. Removing an Android app deletes its SecureStore, so the
key was gone: a new set-up, new values in `app.json`, a new APK and a new activation code for every shop. The owner
asked for a backup made by itself, also when the app is removed.

Ways to do it:

1. **A backup at the moment the app is removed.** Android and iOS run no app code at uninstall: not possible.
2. **A code sent by e-mail, SMS or WhatsApp (OTP).** Needs a paid sender or a server that is always on, and an OTP
   only proves who you are: something must still keep the key to give back. The host has no server on purpose.
3. **A locked file in a phone folder** the owner picks (Downloads). Survives an uninstall, not a lost phone.
4. **A locked copy on GitHub**, which the host already uses, refreshed after every change, brought back with the
   GitHub key and a backup password. Survives an uninstall and a lost phone.

## Decision

Option 4.

- **Where:** a separate secret gist with one file, `ims-host-backup.txt`, described "Smart Inventory app owner backup
  (locked)". Never the licence gist: that gist's id is in every shop's app and anyone can read it. The backup gist's
  id is known only to the owner's GitHub account (meta `backupGistId`).
- **What:** the same backup as the backup text (signing key, GitHub key, meta, plans, shops with activation codes),
  locked on the phone with `lockWithPassword` (PBKDF2-SHA256 310,000 rounds, or scrypt, then XChaCha20-Poly1305)
  before it leaves the phone. GitHub never sees it open.
- **When:** after every successful publish, and once at set-up. A failed copy never fails the publish: its reason is
  kept (meta `githubBackupError`) and shown on More and on Back up host. "Back up now" saves a copy by hand.
- **The backup password** (at least 10 characters) is asked at **New set-up** and kept in SecureStore
  (`ims.host.backupPassword`), next to the signing key, so copies can be made without asking. Without it the GitHub
  backup is off. More → Back up host turns it on or off and changes its password. A new password is kept only when
  the copy made with it reached GitHub; otherwise the old one stays.
- **Bringing it back:** App owner → **From GitHub**: the GitHub key lists the account's gists (secret ones too), the
  newest `ims-host-backup.txt` is opened with the backup password, and the host comes back with the same keys. The
  GitHub key typed then is kept (a new key from the same account works), and the backup stays on with the same
  password and gist. The backup text stays as a second way (**Backup text**); after it, the GitHub backup starts off.
- A deleted backup gist is made again at the next copy.
- **The key the app was built with wins (added 2026-12-31).** A **New set-up** after the app was put on again made
  a new signing key and a new licence gist, while every shop app still read the old ones: new codes were "not
  known". Now:
  - an app with owner values in app.json opens the owner set-up on **From GitHub**; **New set-up** shows a red warning
    and asks before it makes a new key;
  - the backup gist's description names the first 16 hex characters of the public key, and restoring picks the copy
    whose key is the built-in one (named ones first, then older unnamed copies, opened to see their key; at most 10);
  - a backup text with another key is refused on such an app;
  - when the phone's key is not the built-in one, the Shops tab shows **Shops cannot see your changes** with
    **Bring back my key**: the GitHub key already on the phone finds the right copy, the backup password opens it,
    the phone password stays, shops added on this phone that the copy does not have are kept, and the list is
    published so their codes work.

## Consequences

- An app removed by mistake, or a new phone, needs no new APK and no new activation codes: only the GitHub key (a new
  one can always be made) and the backup password.
- The backup password is the weak point: whoever has the GitHub account and guesses it has the signing key. Hence
  the 10-character minimum and the "write it down, nobody can open it without it" notes. A forgotten backup password
  while the phone still works: set a new one (no old password needed, because the phone has the data).
- GitHub's gist list is read only at restore; normal publishing costs one more `PATCH` per change.
- Keys lost before this change cannot come back: that host is set up again once.
