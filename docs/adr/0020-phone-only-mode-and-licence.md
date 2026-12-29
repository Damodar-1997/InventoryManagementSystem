# ADR 0020: Phone-only mode and a licence list in a secret gist

**Status:** Accepted (2026-12-28). Stage 1 built and committed; stages 2–5 built 2026-12-29. Waiting for the owner's
test.
**Design:** [docs/design/10-phone-only-mode.md](../design/10-phone-only-mode.md).

## Context

The owner wants the app to cost nothing to run. A server and its database are the only running cost. They asked for
a hybrid phone app:

- with a feature, the phone works completely on its own: sign-in, permissions and all data, without a server;
- without it, the phone works as it does today;
- the app owner can still switch each shop on or off from anywhere, with a configurable number of days a phone may stay
  offline before it stops.

The owner answered these questions (2026-12-28):

| Question | Answer |
|---|---|
| Who signs in on a phone-only phone | The Owner and staff, each with their own login and role |
| Move a phone-only shop to a server later | Keep it possible |
| First things the phone-only app does | Billing, products, stock, customers (purchases later) |
| Phones | Android only, shared as an APK |
| Where the on/off list lives | A GitHub **secret gist**, signed (not a Google Sheet, not a private repository) |
| Check-in period | Set per shop by the host, default 7 days; past it the phone stops until it connects |
| When stopped | View and backup only, nothing deleted |
| Host pages | Shops, Plans, feature switches per shop, in host mode of the same app |
| Shop sees its features | No |
| "Last seen" | Not now |
| Backup | A file locked with a separate backup password, saved by hand |
| Phones per shop | One; moving to a new phone needs the host |
| Forgotten Owner password | A recovery code at set-up, and a reset code from the host |
| Who chooses phone-only | The host, through the activation code |
| Licence end date | Optional per shop |
| App updates | The host publishes a "new version" notice, optionally required |

## Decision

1. **Three kinds of phone in one app**: server phone (unchanged), shop phone (phone-only) and host phone. An
   activation code is what makes a shop phone.
2. **The licence list** is `licences.json` in a secret gist. Shop phones read it through the GitHub API without a key;
   the host phone writes it with a gists-only GitHub key kept in its secure storage.
   - Signed with Ed25519. The public key and the gist id are built into the app (`mobile/app.json` →
     `expo.extra.licence`).
   - A sequence number that only goes up stops old lists from being replayed.
   - Each shop's entry is locked with XChaCha20-Poly1305 under a key from its activation code (HKDF-SHA256) and found
     by a hash of the code, so readers of the gist see no names or states.
3. **The shop phone decides by itself** from the last good entry: switched off, end date passed, check-in days passed,
   moved to another phone, clock moved back, or update required. Any of these means **stopped**: only viewing
   permissions are kept, and every change is refused. Checks run in the background and never block a working user.
4. **Users and permissions on the phone** use the server's own rules and catalogue. The catalogue (features,
   permissions, built-in roles, plans) is written once in `packages/shared/src/catalog.json`; a server test compares
   it with `FeatureCatalog`, `PermissionCatalog`, `SystemRoles` and `FeaturePlanCatalog`.
5. **Passwords and codes**: scrypt (N = 2¹⁴, r = 8, p = 1) with the settings stored next to each hash. Changed by
   [ADR 0023](0023-fast-password-check-on-phones.md): native PBKDF2-SHA256 where the phone has it, as scrypt in
   JavaScript took 10+ seconds on a phone.
6. **Libraries**: `@noble/curves`, `@noble/hashes`, `@noble/ciphers` (MIT, no dependencies, audited, pure JS). The
   licence code lives in `@ims/shared` under its own entry (`@ims/shared/licence`), so the website does not load it.
7. **Stages** as in design §8. Stage 1 is the licence and both sides' foundation; the shop's data screens come in
   stages 2 to 5.
8. **A local engine instead of new screens** (stages 3–5, design §4.8). The server phone's billing, products, stock,
   customer and dashboard screens are reused unchanged. On a shop phone their `/api/v1` requests go to a handler on
   the phone (`mobile/src/localApi.ts` → `mobile/src/phoneOnly/shop/engine/`) that follows the server's rules and
   answers with the server's shapes and error codes. Only pages the phone app never had (users and roles, settings,
   categories, changing a product, reports, backup, licence) are new.
9. **Backup** (design §4.7) is a file locked with a separate backup password, shared with `expo-sharing` (MIT). Only an
   Owner makes or restores one; restore needs an active licence and keeps this phone's own licence state.

## Alternatives not taken

- **A Google Sheet** (easier to edit by hand): it cannot be signed, so a faked sheet could switch a shop back on.
- **A private GitHub repository**: shop phones would need a read key inside the app, which expires and would have to be
  replaced with a new app version. A secret gist needs no key, and the encryption hides its content anyway.
- **Activation codes with only an end date** (no internet at all): the host could not switch a shop off early.
- **A free cloud server for everything**: free plans change, and it brings back the running cost the owner wants to
  avoid.
- **The phone writing "last seen" back**: it would need a write key on every shop phone. Left out by the owner.

## Consequences

- Shop data lives only on the phone. Backups (stage 5) are the shop's only protection against a lost phone.
- The host's signing key is the most important secret: losing it means a new app version and new activation codes for
  every shop. Host backup is part of stage 1.
- The phone-only engine repeats business rules that the server has (stock ledger, GST, bill numbers). Each rule that
  exists in both places gets shared test vectors, as the bill maths already does (`bill-vectors.json`).
- With the local engine, one set of screens serves both kinds of phone, so a fix to a billing screen helps both. The
  cost: the engine must keep answering like the server; when a server rule or response shape changes, the engine
  must change with it.
- A changed app could skip the licence check. That is accepted for small shops; it cannot be prevented without a server.
- Server mode, the website and the backend do not change, apart from the catalogue test.
- Testing both sides on one phone: while the app runs from the developer's PC (`__DEV__`), test-only cards let one
  phone switch between the app owner and a shop, fill in its own phone code, and start the shop again
  (`mobile/src/phoneOnly/testOnly.tsx`). They never show in the APK given to shops, where a phone stays what it became.
