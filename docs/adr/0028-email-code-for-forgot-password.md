# ADR 0028: E-mail code for a forgotten Owner password (phone-only shop)

- Status: accepted
- Date: 2026-12-31

## Context

A phone-only shop (ADR 0020) had two ways back in after the Owner forgot the password: the recovery code written down
at set-up (offline), and a reset code from the app owner (ADR 0020, design 10 §4.6). Shop owners lose the paper and
do not want to call the app owner. They asked for "send me a code by e-mail", the way banks send an OTP.

The phone has no server. Free e-mail services exist (Brevo about 300 a day, Resend, Mailjet), but their API key is a
secret: inside the APK, anyone could pull it out and send spam in the app owner's name, and the account would be
blocked. A link in the e-mail would also need a web page to change the password.

## Decision

- **A 6-digit code, not a link.** The phone makes the code (from the phone's random bytes, every code as likely),
  keeps only its PBKDF2 hash in shop meta `emailCode` (with the address, the purpose and the end time), and the person
  types it back. It works **once**, for **10 minutes**, with **5 tries**, and only on this phone. `emailCode` is a
  phone-only meta key: never in a backup.
- **A tiny mail helper keeps the key:** `deploy/mail-worker/worker.js`, one file for a Cloudflare Worker (free plan,
  about 100,000 requests a day), sends through Brevo's free plan. Its settings: `BREVO_API_KEY` (secret),
  `SENDER_EMAIL`, `GIST_ID`, optional `GITHUB_TOKEN`, and the KV binding `LIMITS`.
- **Only real shops can ask.** The request carries the shop's activation code; the Worker works out its lookup id
  (`sha256("ims-licence-lookup:" + code)`, first 16 bytes) and finds it in the licence list (cached 60 s; the raw
  gist link when GitHub's API limit is reached). The code is never stored or logged.
- **The e-mail text is fixed** (English, Telugu or Hindi, from the app's language). Only the 6 digits change: nobody can
  use the helper to send their own words or links.
- **Limits** (with `LIMITS` bound): 5 an hour and 10 a day per shop, 10 a day per address. The phone shows "Too many
  e-mails were sent" on HTTP 429.
- **The Owner's e-mail** is saved only after a code sent to it is typed back (More → **E-mail for forgot password**,
  owner's main phone), so a mistyped address is never kept. It is shop data (meta `ownerEmail`) and travels in
  backups.
- **Forgot password?** shows **E-mail code** first when the app has the helper's address and an e-mail is saved; the
  recovery code and the app owner's code stay. A reset by e-mail code counts only for the address saved when the code
  was sent.
- The helper's address is in `mobile/app.json` → `expo.extra.mail.url`. Empty: the e-mail card and the way are hidden.

## Consequences

- Free for the app owner, and no server of their own: two free accounts (Brevo, Cloudflare), set up once
  (manual step 44s), then a new APK with the address.
- Needs internet; the recovery code still works offline.
- Someone with only the e-mail cannot use a code (it is typed into the shop's own phone), and someone with only the
  phone cannot get it. Someone with both, within 10 minutes, can: the same as a bank OTP.
- First e-mails may land in Spam (a Gmail sender sent through Brevo); the app says to look there.
- Staff do not use e-mail: the Owner sets a new password for them in Users.
