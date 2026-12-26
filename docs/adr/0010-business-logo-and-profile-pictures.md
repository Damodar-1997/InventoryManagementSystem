# ADR 0010: Business logo and user profile pictures

- **Status:** Accepted
- **Date:** 2026-12-27
- **Phase:** 7 (follow-up to the restyle)

## Context

The owner asked for three things: drop the fixed app name ("Inventory") from the menu, let a business have its own
logo (also when the Super Admin creates the business), and let administrators set users' profile pictures from the
Users page. The rules that matter: a business never sees another business's pictures, the business is never taken
from the request, and nothing is deleted outright from history.

## Decision

- **Where they are kept.** Pictures use the same file store and `sys.file_attachments` rows as product pictures
  (ADR 0005): `platform.tenants.logo_file_id` and `identity.users.photo_file_id`, each with a foreign key on
  `(tenant_id, file id)` so a business can only point at its own files. Keys are `{tenant}/branding/…` and
  `{tenant}/users/…`. Replacing or removing a picture marks the old attachment row deleted (kept for history) and
  removes the old bytes from the store.
- **What is accepted.** JPEG, PNG or WebP up to 2 MB, recognised from the file's first bytes, not its name or the
  browser's content type (shared `ImageFiles` helper, also used by products). The web checks the same before upload.
- **Who can do what.**
  - Everyone signed in to a business reads its logo, and reads, uploads and removes their own picture on My account
    (`/me/logo`, `/me/photo`). The user is always the signed-in one, never one named in the request. Platform
    administrators belong to no business, so they have no picture.
  - `settings.manage` uploads/removes the logo (`/settings/logo`).
  - `users.view` reads, `users.manage` uploads/removes a user's picture (`/users/{id}/photo`), only for users of
    the signed-in business; another business gets 404.
  - The Super Admin uploads a logo for any business (`/platform/tenants/{id}/logo`, platform permissions). The New
    business form takes an optional logo and uploads it right after the business is created; if only that upload
    fails, the business is still created and the logo can be added on its page.
- **Showing them.** `/me/context`, the users list/detail and the business profile return the picture's file id.
  The id changes on every upload, so the web caches each picture by id and fetches it again only when it changes.
  A new logo bumps the business's context version, so other signed-in users pick it up on their next request.
- **Menu.** The sidebar shows the business logo (or the app icon when there is none, and for the platform) and the
  business name; the fixed "Inventory" title is gone. The user card shows the profile picture or the initials.
- Both changes are audited (`tenant.logo_changed`, `user.photo_changed`) with the old and new file ids.

## Consequences

- No new dependencies.
- The logo is not printed on invoices yet.
