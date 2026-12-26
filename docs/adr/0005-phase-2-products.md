# ADR 0005: Phase 2 (products): search, files, import, labels and concurrency

- **Status:** Accepted
- **Date:** 2026-12-26
- **Phase:** 2

## Context

Phase 2 builds the product catalogue: categories (two levels), units and pack conversions, products with GST fields,
barcodes, a product picture, CSV import and label printing (docs/design/07-roadmap.md). The exit criteria include
search under 150 ms on 50,000 products.

## Decision

**Search.** `pg_trgm` GIN indexes on product name and SKU serve `ILIKE '%term%'` searches. `%`, `_` and `\` typed by a
person are escaped, so "100%" means the text 100%. A search term that is exactly a barcode also finds its product.
Measured through the API (sign-in, permission and feature checks, row-level security, count and page) with 50,000
products in a Docker PostgreSQL 17 on a developer laptop: median 28–87 ms per search. The test
`ProductSearchPerformanceTests` fails if any median goes over 150 ms.

**Editing and history.** Products are archived, never deleted: there is no DELETE endpoint. Saving a product sends the
version it read (PostgreSQL `xmin`); if someone else saved in between, the save is refused with `409 concurrent_edit`
instead of overwriting their change. Every change is in the audit log with old and new values, shown on the product's
History tab.

**Sensitive fields.** The purchase price is hidden without `products.cost.view`, and barcodes are changed only with the
BARCODE feature and `barcodes.manage`. In a save, these fields left out mean "unchanged", so a user who cannot see them
cannot clear them. See docs/permissions.md.

**Units.** Each business starts with standard units (PCS, BOX, PKT, KG, G, L, ML, M, DOZ, SET, PAIR, BTL) with their GST
UQC codes, added when the business is created; a start-up step adds them to businesses created before Phase 2. Stock is
counted in a product's base unit; pack units store how many base units they hold. The base unit can still be changed in
Phase 2; **Phase 3 must block that once the product has stock movements.**

**Tracking.** Batch and expiry tracking need their features. Serial-number tracking is in the data model but refused
by the API until its phase.

**Files.** Product pictures are stored on the local disk under `Storage:Root` (default `App_Data/files`, ignored by
git), behind `IFileStorage`, so object storage can replace it later. Files are never served from a public URL: the API
streams them only to signed-in users of the business. Uploads are checked by their first bytes (JPEG, PNG, WebP), not
by the name or declared type, and limited to 2 MB. Each file's SHA-256 is stored. Replacing or removing a picture marks
the old row deleted and removes its bytes after the database change commits.

**Import.** CSV, parsed by our own small RFC 4180 parser (no new dependency; CsvHelper from the design list is not
needed). Up to 5,000 rows and 5 MB. Every row is validated with the same rules as the product form, and the file is
saved in one transaction only if no row has a problem. "Check file" (dry run) is the default. Categories and
subcategories are created as needed; units must exist. With "update existing", rows match products by SKU and columns
missing from the file keep their current values.

**Labels.** Drawn in the browser with bwip-js (MIT, no dependencies; replaces JsBarcode and qrcode in the design list,
since one library covers EAN, UPC, Code 128 and QR). It is loaded only on the labels page, and its SVG is shown as an
image so it never runs inside the page. In-store barcodes are EAN-13 with the GS1 prefix 20 (reserved for in-store
use), unique within the business.

**Deviations from the schema in docs/design/02.**
- `sys.file_attachments.tenant_id` is NOT NULL: platform-level files are not needed yet, and a non-null tenant keeps
  row-level security simple.
- The `sync_version` columns for mobile sync are not added yet; they arrive with the sync work (Phase 9), with a
  migration that backfills them.
- Supplier mapping is a placeholder on the product page; it is built with Suppliers in Phase 4.
- Opening stock is entered in Inventory (Phase 3), not on the product form.

## Consequences

- Search stays fast without a search engine, until much larger catalogues. Beyond about a million products per business,
  revisit (full-text search or a dedicated search service).
- Local file storage limits the API to one server, or needs a shared volume. Moving to S3-compatible storage means
  implementing `IFileStorage`; no other code changes.
- The label library is about 250 kB gzipped, loaded only when labels are printed.
