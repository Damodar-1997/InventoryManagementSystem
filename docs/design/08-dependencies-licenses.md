# 08 · Open-Source Dependency and Licence List

Status: **Draft for review** · Covers item 14 of the First Task.

> These licences are as of my knowledge at the time of writing. The brief asks that each one be **verified**. Phase 0 adds an automated licence check to CI (`nuget-license` for .NET via `scripts/check-licenses.ps1`; a dependency-free Node script, `scripts/check-npm-licenses.mjs`, for the production npm dependencies of web and mobile) that fails the build on any licence not on the allow-list. The generated inventories are `docs/licenses/THIRD-PARTY-NUGET.md` and `docs/licenses/THIRD-PARTY-NPM.md`.
>
> **Allow-list:** MIT, Apache-2.0, BSD-2/3-Clause, ISC, PostgreSQL, MS-PL, 0BSD, Unlicense, CC0, Zlib, MPL-2.0 (file-level copyleft, OK unmodified).
> **npm-only additions** (`docs/licenses/allowed-licenses-npm-extra.json`, reviewed in Phase 0): BlueOak-1.0.0 (permissive, OSI-approved; graceful-fs, minimatch, sax), Python-2.0 (permissive PSF licence; argparse), CC-BY-4.0 (attribution-only data licence; caniuse-lite browser data used at build time). OFL-1.1 (SIL Open Font License, added with the design restyle; the Commissioner, Schibsted Grotesk and Source Code Pro web fonts, bundled through @fontsource so no page calls a font CDN; fonts may be used, bundled and embedded commercially, only not sold on their own). All allow commercial use.
> **Review required:** LGPL (OK if dynamically linked and unmodified), AGPL (tools/servers we run unmodified only, never linked into our code).
> **Not allowed:** commercial / source-available / "free under revenue X" licences.

## 1. Backend (.NET)

| Package | Purpose | Licence |
|---|---|---|
| .NET 10 SDK / ASP.NET Core / EF Core | Runtime, Web API, ORM | MIT |
| ASP.NET Core Identity | Users, password hashing, lockout, 2FA | MIT |
| Microsoft.AspNetCore.Authentication.JwtBearer, Microsoft.IdentityModel.JsonWebTokens | JWT issue and validate | MIT |
| Microsoft.AspNetCore.OpenApi | OpenAPI document | MIT |
| Microsoft.AspNetCore.SpaProxy | Development only: F5 in Visual Studio also starts the web dev server | MIT |
| Swashbuckle.AspNetCore.SwaggerUI *or* Scalar.AspNetCore | API docs UI | MIT / MIT |
| Npgsql + Npgsql.EntityFrameworkCore.PostgreSQL | PostgreSQL driver + EF provider | PostgreSQL |
| EFCore.NamingConventions | snake_case table and column names | Apache-2.0 |
| FluentValidation | Input validation | Apache-2.0 |
| Riok.Mapperly | Source-generated mapping | Apache-2.0 |
| Scrutor | Assembly scanning for handlers | MIT |
| Serilog (+ Sinks.Console, Enrichers) | Structured logging | Apache-2.0 |
| OpenTelemetry .NET (+ Prometheus exporter) | Metrics and traces | Apache-2.0 |
| Quartz.NET | Scheduled background jobs | Apache-2.0 |
| DocumentFormat.OpenXml (Open XML SDK, + System.IO.Packaging) | Excel and Word exports (Phase 7, ADR 0011). Chosen over ClosedXML, which pulls in SixLabors.Fonts (Split Licence) | MIT |
| CsvHelper | CSV import/export | MS-PL / Apache-2.0 (dual). *Not needed for import: Phase 2 uses its own RFC 4180 parser (ADR 0005); reconsider for export.* |
| PdfPig | PDF exports of reports (Phase 7, ADR 0011). Uses a system font with the ₹ sign (Arial / DejaVu Sans; the Docker image installs fonts-dejavu-core) | Apache-2.0 |
| SkiaSharp | Image validation and re-encoding | MIT |
| MailKit (+ MimeKit.Core, BouncyCastle.Cryptography) | Sending bill e-mails over SMTP from the business mailbox (Phase 7, ADR 0009) | MIT |
| Dapper (optional, reports) | Lightweight SQL mapping | Apache-2.0 |
| Polly (via Microsoft.Extensions.Http.Resilience) | Retries for optional outbound adapters | BSD-3-Clause |
| Otp.NET (if not using Identity's built-in TOTP) | TOTP | MIT |

**Tests:** xUnit v3 (Apache-2.0) · **Shouldly** (BSD-3-Clause) for assertions · NSubstitute (BSD-3-Clause) · Testcontainers for .NET (MIT) · Respawn (Apache-2.0) · Bogus (MIT) · NetArchTest.Rules (MIT) · Microsoft.AspNetCore.Mvc.Testing (MIT) · coverlet (MIT).

## 2. Web frontend

| Package | Purpose | Licence |
|---|---|---|
| React, React DOM | UI | MIT |
| TypeScript | Language | Apache-2.0 |
| Vite (+ @vitejs/plugin-react) | Build / dev server | MIT |
| Tailwind CSS | Styling | MIT |
| shadcn/ui (copied components) + Radix UI primitives | Component kit | MIT |
| lucide-react | Icons | ISC |
| TanStack Query | Server state, caching | MIT |
| TanStack Table | Data tables | MIT |
| TanStack Router *or* React Router | Routing | MIT / MIT |
| React Hook Form + @hookform/resolvers | Forms | MIT |
| Zod | Schemas and validation (shared with mobile) | MIT |
| Recharts | Charts | MIT |
| sonner | Toasts | MIT |
| date-fns (+ date-fns-tz) | Dates and tenant time zones | MIT |
| decimal.js | Exact money math in the browser | MIT |
| openapi-typescript + openapi-fetch *or* orval | Generated API client | MIT |
| @zxing/browser | Camera barcode scan on web (optional) | Apache-2.0 / MIT (verify) |
| ~~JsBarcode, qrcode~~ **bwip-js** (installed in Phase 2, 4.11) | Barcode / QR label generation (EAN, UPC, Code 128, QR), lazy-loaded | MIT, no dependencies (ADR 0005) |
| i18next + react-i18next (later) | Translations (Hindi/Marathi etc.) | MIT |

**Tests and tooling:** Vitest (MIT) · Testing Library (MIT) · jsdom (MIT) · MSW (MIT) · Playwright (Apache-2.0) · **oxlint** (MIT; the current Vite template's linter, replaces ESLint) · npm workspaces (Artistic-2.0, ships with Node; see ADR 0003).

*As installed in Phase 0:* React 19.3, Vite 8.4, TypeScript 7.1 (web/shared) and 6.0 (mobile, as pinned by Expo SDK 58), Tailwind CSS 4.3, React Router 8.5, TanStack Query 5.108, class-variance-authority, clsx, tailwind-merge (all MIT; lucide-react ISC).

## 3. Mobile

| Package | Purpose | Licence |
|---|---|---|
| React Native, Expo SDK, Expo Router | App framework | MIT |
| expo-sqlite | Offline database | MIT |
| expo-secure-store | Tokens / PIN hash | MIT |
| expo-local-authentication | Biometric unlock | MIT |
| expo-camera | Barcode scanning | MIT |
| expo-background-task, expo-task-manager | Background sync | MIT |
| expo-crypto | PIN hash, ids | MIT |
| expo-image | Product pictures on the billing tiles, kept on the phone | MIT |
| expo-image-picker, expo-image-manipulator | Take or choose a product picture on the phone, made smaller before upload | MIT |
| expo-device | Phone model name (Phones list) | MIT |
| expo-haptics | A short vibration when a product is added or a bill is saved | MIT |
| lucide-react-native | The app's icons, the same set as the website (each icon imported on its own) | ISC |
| expo-print, expo-sharing | Print / share PDF | MIT |
| expo-network | Connectivity events | MIT |
| TanStack Query, Zod, decimal.js, packages/shared | Shared with web | MIT |
| Bluetooth ESC/POS printer library | Thermal printing | **TBD in Phase 9 spike: many candidates have unclear licences** |

**Tests:** Jest (MIT) · React Native Testing Library (MIT) · Maestro (Apache-2.0) for end-to-end tests on emulators.

## 4. Infrastructure and operations

| Tool | Purpose | Licence |
|---|---|---|
| PostgreSQL 17+ | Database | PostgreSQL |
| pg_trgm (contrib) | Fuzzy product search | PostgreSQL |
| Docker Engine / Docker Compose | Containers | Apache-2.0 |
| Caddy | Reverse proxy, automatic HTTPS | Apache-2.0 |
| pgBackRest (optional) | PITR backups | MIT |
| age | Backup encryption | BSD-3-Clause |
| Prometheus | Metrics | Apache-2.0 |
| Grafana, Loki (optional) | Dashboards / log search | AGPL-3.0: OK self-hosted and unmodified |
| PgBouncer (later) | Connection pooling | ISC |
| Valkey (later, multi-instance only) | Shared cache | BSD-3-Clause |
| GitHub Actions | CI | Free tier for public repos / limited minutes for private repos |
| k6 (Phase 10) | Load testing tool | AGPL-3.0: used as a tool only |

## 5. Deliberately avoided (licence or cost traps)

| Avoided | Why | Used instead |
|---|---|---|
| MediatR (v13+), AutoMapper (v15+) | Moved to commercial licences in 2025 | Plain handlers + Scrutor, Mapperly |
| FluentAssertions v8+ | Commercial licence since 2025 | Shouldly |
| MassTransit v9+ | Commercial | Not needed (monolith) |
| Duende IdentityServer | Commercial above a small revenue limit | ASP.NET Core Identity + own JWT issuer |
| QuestPDF | Free only below a revenue threshold | PdfPig (Apache-2.0) |
| PDFsharp + MigraDoc 6.5+ | Re-licensed from MIT to AGPL-3.0 (found when adding exports, Dec 2026) | PdfPig (Apache-2.0) |
| ImageSharp (Six Labors Split Licence) | Commercial above a revenue threshold | SkiaSharp |
| EPPlus (v5+) | Polyform Non-Commercial | Open XML SDK |
| iText | AGPL / commercial | PdfPig |
| Redis 7.4+ | RSAL/SSPL, later AGPL | Valkey (BSD) when needed |
| MinIO | AGPL, community edition in maintenance mode | Local volume; any S3 provider via adapter |
| Hangfire Pro / Seq / Datadog / Sentry SaaS | Paid tiers | Quartz.NET, Serilog + Grafana/Loki (optional) |
| Paid SMS / WhatsApp / e-mail APIs | Usage charges | Optional adapters, off by default |
| Expo EAS Build (paid tiers) | Cloud builds can cost money | Local builds (`npx expo prebuild` + Gradle / Xcode). EAS free tier optional |

## 6. Costs that cannot be avoided

- **Apple Developer Program** (about US$99/year) to publish the iOS app, and a **Mac** to build it locally (or a paid cloud build).
- **Google Play** developer registration (one-time US$25).
- **A server** for hosting (any VPS, roughly 2 vCPU / 4 GB RAM to start) and a **domain name** for HTTPS.
