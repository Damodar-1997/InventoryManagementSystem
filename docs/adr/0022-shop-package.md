# ADR 0022: Export and import the whole phone-only shop as a package

**Status:** Accepted (2026-12-29). Built; not yet tried on real phones.
**Design:** [docs/design/10-phone-only-mode.md §4.7a](../design/10-phone-only-mode.md). **Builds on:** [ADR 0020](0020-phone-only-mode-and-licence.md).

## Context

A phone-only shop keeps all its data on the owner's phone. It already has a backup (owner only, one backup password,
a text file). The owner asked for an **Export package** option: the whole shop (users, products, categories and all
other data) in a compressed file, that can be **imported on the same phone or a new phone**, with the options shown
by permission.

## Decision

1. **Format: a normal ZIP file** (`shop-package-{code}-{date}.zip`), made with **fflate** 0.8.4 (MIT, no dependencies,
   pure JavaScript, so it runs on Hermes without native code). Inside: `manifest.json` and `README.txt` (readable
   without the password), and `shop-data.locked`.
2. **Compressed, then locked.** `shop-data.locked` is an inner ZIP (tables as JSON, deflated; pictures stored as they
   are, JPEG being compressed already), locked with a **password chosen at export** (scrypt + XChaCha20-Poly1305, the
   backup's lock, in a new byte form `lockBytesWithPassword`). The data holds password hashes and customers' phone
   numbers, so an unlocked file must not leave the phone.
3. **Same data as the backup**, through the same code (`readShopTables`, `replaceShopData`): every table and the
   pictures; the phone's own `meta` keys and licence stay the phone's own.
4. **Permissions** `shop.package.export` and `shop.package.import`, phone-only (`PHONE_PERMISSIONS`), not in the
   server's catalogue. The Owner role has both; other roles get them on **Users and roles**. The engine of the page
   checks them again, not only the screen. Export stays possible on a stopped licence; import does not.
5. **Owner's phone only.** Staff phones (ADR 0021) hold part of the shop or none, so they cannot export or import.
6. A new phone imports from the first set-up screen, before any user exists, like a backup restore.

## Consequences

- The backup stays as it was; the package is the shareable, permission-based way to move or keep a whole shop.
- Old packages open in newer apps (columns missing in the file are left at their defaults); a package from a newer app
  is refused with "Update this app first."
- Losing the package password means the package cannot be opened. The screen says so when the password is chosen.
- The whole package is built in memory: a shop with very many pictures makes a large file. To be measured on a real
  phone.
