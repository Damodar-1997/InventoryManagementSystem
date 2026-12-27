# ADR 0017: Two-factor backup codes and moving to a new phone

**Status:** Accepted (2026-12-27).

## Context

Two-factor sign-in (authenticator app, TOTP) was required for the Super Admin and optional for business users (the
TWO_FACTOR feature). A lost or broken phone locked the account out: getting back in needed a change in the database.
There was also no way to move the authenticator to a new phone. The user asked for both, starting with the app
owner.

## Decision

**Backup codes**

- `POST /api/v1/auth/two-factor/backup-codes` with the current password makes 10 one-time codes (`XXXXX-XXXXX`, from
  an alphabet without 0/O/1/I/L, about 49 bits each). The old codes stop working. The codes are returned this once.
- Only an HMAC-SHA256 of each code is stored, keyed by the user id, in `identity.user_tokens` (provider `Inventory`,
  name `BackupCodes`). ASP.NET Identity's own recovery-code store keeps the codes as plain text, so it is not used.
- Sign-in takes `backupCode` instead of `twoFactorCode`. A wrong code counts towards the lock-out like a wrong
  authenticator code (`401 invalid_backup_code`). A used code is removed in the same save as the sign-in; the save
  checks the account's concurrency stamp, so one code used twice at the same moment works only once.
- `GET /api/v1/auth/two-factor` and `/me/context` (`user.backupCodesLeft`) give the number left. The web warns on
  My account (and on the Super Admin dashboard) when none or three or fewer are left.
- Audited: `two_factor.backup_codes_created`, `two_factor.backup_code_used`. The sign-in's `amr` is `pwd rec`.

**Moving to a new phone**

- `POST /api/v1/auth/two-factor/move` with the current password returns a new key and `otpauth://` URI. The key waits
  in `user_tokens` (`PendingAuthenticatorKey`) for 15 minutes. The old phone keeps working meanwhile, so a move that
  is never finished cannot lock anyone out.
- `POST /api/v1/auth/two-factor/move/finish` with a code from the new phone swaps the keys in one save, gives a new
  security stamp, ends every session of the user (the old phone may be lost or stolen) and returns a fresh session
  for this device. A wrong code counts towards the lock-out. The code is checked by `Totp` (RFC 6238, HMAC-SHA1,
  30-second steps, one step either side), because Identity can only check the key it has already stored.
- Audited: `two_factor.authenticator_moved`.

**Optional for the Super Admin too.** The app owner asked to decide whether the Super Admin uses
two-factor. So the first sign-in no longer forces the set-up (only the bootstrap password must be changed), the Super
Admin may sign in on the web and the phone without a code when it is off, and may turn it off. The Super Admin
dashboard gives a reminder while it is off, and turning it off shows a stronger warning (the account can open every
business). The `TwoFactorSetup` token limit stays in the code but is no longer given out.

**Turning it off** (`POST /two-factor/disable`): with the password and a current authenticator or backup code. The
key, backup codes and any half-done move are deleted (`two_factor.disabled`). On My account a switch turns it on
(set-up) or off; backup codes and the move show only while it is on.

**Closed gap:** `POST /two-factor/setup` no longer returns the key once two-factor is on (`409 conflict`). Before, any
signed-in session could read the authenticator key again.

**Where:** the web (My account, sign-in page) and the phone's sign-in screen (backup code). Making codes and moving
the phone are on the web only, like the first set-up.

## Not done

- An Owner or the Super Admin turning off another user's two-factor (for a user without backup codes).
- Setting up or moving two-factor in the phone app.

## Consequences

- A Super Admin who saves the backup codes can always get back in without database access.
- Passwords are asked again before codes are made or the phone is moved, so an unattended signed-in browser cannot
  take over the account's second factor.
