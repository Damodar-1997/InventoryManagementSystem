# ADR 0029: Staff sign-in with a Shop code (phone-only shop)

- Status: accepted
- Date: 2027-01-01

## Context

In a phone-only shop (ADR 0020) the Owner adds people in More → Users. Those people could only sign in on the
Owner's phone, or on a staff phone the Owner added by QR code or phone file (ADR 0021). Owners expected the simple
way: "I made a user for Ravi, so Ravi installs the app and signs in with the user name and password I gave him."
That cannot work on its own: the shop's data, and the user list, live only on the Owner's phone. A fresh phone has
nothing to check the password against.

Saving password hashes in the GitHub licence gist was considered and rejected: shop phones have no GitHub key to
write it; anyone with the APK can read the gist, so a hash there could be guessed offline; a hash alone brings no shop
data to the new phone; and GitHub limits how often the gist can be read.

## Decision

- **One Shop code per shop**, 6 letters and numbers (Crockford base-32), shown as `7KQ-2M9`. It is not secret and is
  not the activation code. The Owner's phone makes it the first time it is needed and claims it on the app owner's
  helper (shop meta `shopCode`); the helper ties it to the shop's licence lookup id, so no other shop can use it.
  It is shown in More → Phones.
- **The Owner's phone makes the staff phone ahead of time.** When the Owner adds a person, or gives them a new
  temporary password, with **"Let them sign in on their own phone"** ticked (on by default for a new person, where
  the shop has `PHONE_SYNC` and the app has the helper), the Owner's phone:
  1. makes a new sync phone (the same `createPhone` as a phone file: phone key, bill series, full copy of the shop);
  2. works out, from the password, the Shop code and the user name (lower case):
     `K = PBKDF2-HMAC-SHA256(password, "ims-join:" + shopCode + ":" + userName, 310 000 rounds)`,
     `userKey = sha256("ims-join-user:" + shopCode + ":" + userName)`,
     `proof = sha256("ims-join-proof:" + K)`, `wrapKey = sha256("ims-join-wrap:" + K)`
     (`joinSecrets` in `@ims/shared/licence`);
  3. locks the phone package with a random 32-byte key (XChaCha20-Poly1305), and that key with `wrapKey`;
  4. sends `{shopCode, userKey, proof, wrapped key, package}` to the helper with the shop's activation code.
- **The helper** (`deploy/mail-worker/worker.js`, the same Cloudflare Worker as the e-mail codes, ADR 0028) keeps it in
  KV (`JOINS` if bound, otherwise `LIMITS`) for **30 days**. It never sees the password and cannot open the package.
- **Staff sign-in** on the new phone: Use on this phone only → Staff sign-in → Shop code, user name, password. The
  phone works out the same `userKey` and `proof`; the helper gives the package only for the right proof, **once**
  (then deletes it), with **5 wrong tries, then 15 minutes' wait**. A wrong Shop code, an unknown person and a wrong
  password all get the same answer. The phone opens the package and becomes a "works alone, syncs later" staff phone
  (the same `setUpFrom` as a phone file). The person then signs in with the same user name and password and must
  choose their own password (the temporary password has `must_change_password`).
- **Phones allowed still applies**: each package takes a place when it is made. A new package for the same person
  replaces the old one, and the old phone is removed if it never synced. Switching a person off, or removing their
  phone from More → Phones, deletes the waiting package from the helper. A package that cannot be saved removes its
  phone row completely.
- The copy in the package is as old as the moment it was made; the first sync with the Owner's phone brings the rest.
- Package notes (`joinPackages`: user id → userKey, phone id, date) stay in shop meta on the Owner's phone; they are
  not sent to staff phones.

## Consequences

- Staff need the internet once, and the Owner's phone needs it when adding the person. After that everything is
  offline, as before.
- KV free plan: 1,000 writes a day. A package costs 2 writes, a wrong try 1. Enough for many shops; the app owner can
  move to `JOINS` or the paid plan if it grows.
- A shop that is very big (many pictures) may be over the 20 MB limit; the Owner then adds the phone with QR code or
  phone file, which still work.
- Someone who learns a person's temporary password and the Shop code could join before them. The Owner gives the
  password in person, as before; the person changes it at first sign-in; and the phone shows on the Owner's Phones
  list, where it can be removed.
