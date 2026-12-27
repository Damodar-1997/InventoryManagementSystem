# ADR 0014: Show/hide password and self-service "Forgot password"

**Status:** Accepted (2026-12-27)

## Context

People could not see what they typed in password boxes. A forgotten password always needed the Owner, who had to
notice and reset it. The user asked for show/hide and "Forgot password" on both the web and the phone. Asked how the
code should reach people, the user chose: an e-mail code, with the Owner told when e-mail is not possible.

Each business sends e-mail from its own mailbox (ADR 0009). The server had no mailbox of its own.

## Decision

**Show/hide.**
- On the web, every password box uses `PasswordInput`, which has an eye button. The box goes back to hidden when its
  form is sent.
- On the phone, every secret `Field` (passwords and PINs) gets a Show/Hide button.

**Forgot password**, using `POST /auth/forgot-password` and `POST /auth/reset-password`. Both are anonymous and use
the sign-in rate limit.

1. `forgot-password` takes the user name or e-mail. It only queues the request (`PasswordResetQueue`, in memory), and
   it always answers **204**. Its answer and timing are the same for every name, so it cannot be used to find
   accounts.
2. `PasswordResetWorker` handles each request in the system scope:
   - **Account cannot sign in** (unknown, deactivated, or the business is not active): nothing happens.
   - **Too soon or too many:** at most one code every 60 seconds and 5 an hour per account.
   - **Business user:** if the person has an e-mail address and the business has a mailbox, a 6-digit code is
     e-mailed. It is valid for 15 minutes. Otherwise, or if the send fails, a `password_help` notification goes to
     users with `users.manage`. It is deduplicated while unread and links to the user's page.
   - **Super Admin:** the code is sent from the server's mailbox, set in `Email:Platform:*`. In development and
     tests the pickup folder is used.
3. Only a salted SHA-256 of the code is stored, in `identity.user_tokens` (provider `ims`, name `password_reset`).
   The same row holds the expiry, the tries and the resend limits. No migration was needed for it. The code never
   goes into the e-mail outbox table.
4. `reset-password` checks the code in constant time:
   - A wrong, expired or missing code, and an unknown account, all give the same field error.
   - After 5 wrong tries the code is erased.
   - A refused new password keeps the code usable.
   - On success it sets the password through Identity (same rules as everywhere else), clears *must change
     password*, unlocks the account, ends every session, and writes the audit entry `password.reset` (`byCode`).
   - Two-factor sign-in is still required afterwards.

Migration `PasswordHelpNotification` adds `password_help` to the notification type check.

## Consequences

- Queued requests are lost if the server restarts; the person simply asks again.
- If the business has Notifications switched off, nobody is told when no e-mail can be sent. The screen still tells
  people to ask their Owner.
- A Super Admin needs `Email:Platform` set on the server to reset their own password this way.
- Tests: `PasswordRecoveryTests` (3) on the server and `ForgotPassword.test.tsx` (3) on the web. The phone screens
  are checked by type check, lint and the bundle build only.
