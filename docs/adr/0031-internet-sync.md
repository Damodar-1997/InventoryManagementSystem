# ADR 0031: Internet sync between a shop's phones (phone-only shop)

- Status: accepted
- Date: 2027-01-01

## Context

A staff phone that "works alone, syncs later" (design 11, ADR 0021) gets the owner's new products, prices and stock
only when it syncs: directly over the shop's Wi-Fi or hotspot, or with sync and reply files sent by hand. A staff
member at another branch, at home or on the road waits until someone sends files. The shop owner asked for sync
over the internet, from anywhere, at no cost.

The phones have no server. They already use the app owner's free Cloudflare helper (ADR 0028, 0029).

## Decision

1. **Post boxes on the helper.** Each staff phone has two boxes: **up** (staff phone → owner's phone) and **down**
   (owner's phone → staff phone). A box id is `sha256("ims-box-up:" + phoneKey)` / `"ims-box-down:"`, so only the two
   phones that hold the phone's key can find a box. The boxes live in a free Cloudflare **D1** database bound as `SYNC`.
2. **The same packages as Wi-Fi and file sync.** A packet is the existing sync package (design 11 §5), sealed with the
   phone's key (`sealMessage`) exactly like a sync file. The helper stores text it cannot read.
3. **One packet per box, replaced.** Each packet holds everything the other side has not confirmed (its `ack`), so a
   new packet replaces the old one and a phone that was off for days loses nothing. Merging is already idempotent
   (facts are only added, records keep the newest change).
4. **Who may write.** Reading needs only the box id (which only the two phones know). Writing also needs the shop's
   activation code, checked against the licence list, and at most 3000 writes a shop a day. A packet is at most 20 MB
   (kept in parts of 1.9 MB, D1's row limit). Boxes nobody touched for 30 days are emptied.
5. **When.** While the app is open: every minute after something moved, slowing to every 5 minutes when nothing does;
   at once when the app comes to the front; and the phone's background task (at most every 15 minutes, the phone
   decides). The owner's phone asks about all its staff phones' boxes with one request (`POST /box/many`), and
   `If-None-Match` makes an unchanged box cost almost nothing. This keeps a shop well inside the free plan
   (100 000 helper requests and 100 000 D1 row writes a day for all shops together).
6. **The owner decides.** Phones page → **Sync over the internet** (on by default when the app has the helper). The
   choice travels to the staff phones with the shop settings (`internetSync` in the shared settings); switching it off
   sends one last round so staff phones hear it.
7. **Wi-Fi and file sync stay.** They need no internet and carry the same packages, so all three ways mix freely.
8. A removed phone gets a sealed "not part of the shop any more" packet in its down box.

## Consequences

- Staff phones get the owner's changes from anywhere, with no files to send, at no cost.
- Both phones must be online at some time: the owner's phone answers only while its app runs (or its background task).
- The app owner pastes the new helper and adds one D1 database binding named `SYNC` (user manual 44s). Until then the
  Phones page shows "Internet sync is not switched on at the app owner's helper yet".
- New product pictures make packets bigger; a very big first sync is better done once over Wi-Fi.
- Free-plan limits are shared by all shops; a growing number of shops may one day need the paid Workers plan
  (USD 5 a month) or slower checks.
