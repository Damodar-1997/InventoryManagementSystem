# ADR 0011: Exports: reports to Excel, Word and PDF; products and stock to Excel; the dashboard to PDF

- **Status:** Accepted
- **Date:** 2026-12-27
- **Phase:** 7 (reports, export)

## Context

The owner asked to download reports as PDF, Word and Excel, and the product and stock lists as Excel, with two
choices on the lists: **Export** (what the screen shows) and **Full export** (all the data). The rules that matter: no
tenant sees another's data, features and permissions are enforced on the server, costs stay hidden without
`products.cost.view`, and only free, commercially usable libraries.

## Decision

- **Files are made on the server**, by the same services the screens use, so tenant isolation (filters and row-level
  security), warehouse access and the cost permission apply unchanged, and a full export needs no paging in the browser.
- **Libraries.** Excel and Word: Microsoft's Open XML SDK (`DocumentFormat.OpenXml`, MIT). PDF: PdfPig (Apache-2.0).
  PDFsharp/MigraDoc was the plan, but version 6.5 is now AGPL-3.0, so it was dropped; ClosedXML was skipped because it
  pulls in SixLabors.Fonts (Split Licence). The PDF uses a system font with the ₹ sign (Arial on Windows, DejaVu Sans
  on Linux; the Docker image installs `fonts-dejavu-core`); with none it falls back to Helvetica and prints "Rs.".
- **Reports** (`GET /reports/{code}/export?format=xlsx|docx|pdf` + the report's filters): the whole report, every row,
  with the heading (business, title, period, filters, time), headline figures, totals and notes. Needs the report's
  own access plus `ADVANCED_REPORTS` and `reports.export` (as the permission catalogue already declared).
- **Products** (`GET /products/export`) and **stock** (`GET /inventory/stock/export`), Excel only:
  - `scope=page` (**Export**): the list's filters, sort and page, so at most one page (25 rows on screen, 100 at most).
  - `scope=all` (**Full export**): everything the user may see, ignoring filters: every product including inactive
    and archived ones; every non-archived product's stock across the user's warehouses. Capped at 100,000 rows.
  - New permissions `products.export` and `inventory.export` (Owner, Manager, Inventory Manager by default; existing
    businesses get them through the start-up permission sync).
- **Dashboard** (`GET /dashboard/export`, **Export PDF** on the dashboard): one PDF laid out like the screen — the
  figure cards, the last 14 days' sales as a bar chart, sales by week and by month, stock health as a coloured bar,
  stock value by category, best sellers and stock alerts. It is built from the same dashboard data, so it holds only
  the cards the user's features and permissions allow (no stock value or profit without the cost permission). It
  needs only `dashboard.view`, like the dashboard itself: it shows nothing the user cannot already see.
- **Excel cells keep their type**: money, quantities, percentages and dates are numbers with formats, so the sheet can
  be summed and sorted; text is written as text cells, never formulas (no formula injection). The heading row is
  frozen and filterable. Word and PDF repeat the table heading on every page; tables with more than six columns are
  landscape; PDF pages are numbered "Page n of N".
- Every export is audited as `data.exported` with what, the scope or format, and the row count.

## Consequences

- Very large exports are built in memory in the request; a background job and download notification (roadmap) can
  replace this if a business grows past the 100,000-row cap.
- Text in scripts other than Latin (for example Hindi product names) shows in Excel and Word, but in the PDF only as
  far as the system font has the letters.
- CSV export is not offered; Excel opens in every spreadsheet program the users have.
