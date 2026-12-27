# Smart Inventory Management System

A multi-tenant inventory, billing and accounting platform for small businesses (retail shops, wholesalers, distributors), with a web app and an offline-capable Android/iOS app. It uses free and open-source software only.

**Status:** Phases 0–3 built (tooling, foundation, products, inventory), Phase 5 part A (customers, billing, invoices, payments), Phase 7 (reports, dashboard, notifications, exports) and Phase 9 (the mobile app, with offline billing and sync). Next: Phase 4 (purchases), Phase 5 part B (quotations, sales orders, returns) or Phase 6 (finance). See the [roadmap](docs/design/07-roadmap.md).

## Repository layout

| Path | What |
|---|---|
| `backend/` | ASP.NET Core Web API (.NET 10 LTS): Clean Architecture, modular monolith |
| `web/` | React + TypeScript + Tailwind + shadcn/ui-style SPA (Vite) |
| `mobile/` | React Native + Expo app (Android/iOS) |
| `packages/shared/` | TypeScript code shared by web and mobile (API client, contracts, paging) |
| `deploy/` | Docker Compose, Caddy (TLS + reverse proxy), backup scripts |
| `docs/design/` | Approved architecture and database design |
| `docs/adr/` | Architecture decision records |
| `docs/licenses/` | Licence allow-list and generated third-party inventory |
| `scripts/` | Developer and CI scripts |

## Prerequisites

| Tool | Version | Needed for |
|---|---|---|
| .NET SDK | 10.0.x (pinned in `global.json`) | backend |
| Docker Desktop | current | local PostgreSQL, full stack |
| Node.js | 22 LTS or newer (CI uses `.nvmrc`) with npm | web, mobile ([ADR 0003](docs/adr/0003-npm-workspaces-and-oxlint.md)) |
| Expo Go app *(optional)* | matching Expo SDK 58 | running the mobile app on a phone |
| Git | any recent | — |

> **Windows:** this repo has deep paths (`node_modules`). Run `git config core.longpaths true`, and if possible enable long paths in Windows (`LongPathsEnabled`) or keep the clone near the drive root (e.g. `C:\src\InventoryManagementSystem`).

## Run locally

```powershell
# 1. Database (PostgreSQL 17 on localhost:5432, dev-only password)
docker compose -f deploy/docker-compose.dev.yml up -d
```

> **Without Docker:** with PostgreSQL installed locally (16 or newer, port 5432), run `scripts/dev-db-setup.sql` once as the `postgres` superuser instead:
> `& "C:\Program Files\PostgreSQL\19\bin\psql.exe" -U postgres -h localhost -f scripts/dev-db-setup.sql`
> (Stack Builder add-ons such as PEM are not needed.)

```powershell
# 2. API on http://localhost:5080 (Swagger UI at /swagger)
dotnet run --project backend/src/Inventory.API
```

```powershell
# 3. Install JavaScript dependencies once (all workspaces)
npm install
```

```powershell
# 4. Web app on http://localhost:5173 (proxies /api and /health to the API)
npm run web:dev
```

> **Visual Studio:** open `backend/Inventory.slnx`, set **Inventory.API** as the startup project and press **F5** with the **http** profile. It starts the API and the web app together and opens http://localhost:5173 (Swagger stays at http://localhost:5080/swagger). Pick the **api-only** profile to start just the API and open Swagger. Run `npm install` once first.

> **Phone app, one click:** in Visual Studio pick the **phone** profile and press **F5**. It starts the API on the network (`http://*:5080`), the web app, and a second window with the Expo dev server pointed at this PC's Wi-Fi address (`PhoneAppLauncher`, Development only). Scan that window's QR code with the **Expo Go** app on a phone on the same Wi-Fi. The first time, allow the Windows firewall prompt for **private networks**. If the Expo window is still open from an earlier run, it is reused.

```powershell
# 5. Mobile app by hand (Expo), from this folder. The app finds the API on the PC that serves it (port 5080);
#    set EXPO_PUBLIC_API_URL to use another address.
npm run mobile:start
```

> **Mobile sign-in** needs the business's **Mobile Application** feature (on in the Standard and Complete plans) and the **mobile.use** permission (Owner, Manager, Inventory Manager, Billing Operator and Staff have it; Accountant does not). Super Admins use the web app only. See [ADR 0012](docs/adr/0012-mobile-app-part-a.md).
>
> **Offline billing** needs the **Offline Billing** feature and the **sales.offline.create** permission (Owner, Manager, Billing Operator). Open the app once with internet so it saves the products; after that bills, payments and new customers are kept on the phone and sent by themselves. Problems a manager must decide are on the web under **Offline sync**. See [ADR 0013](docs/adr/0013-mobile-app-part-b-offline.md).
>
> **Forgot password** (web and phone) e-mails a 6-digit code from the business's own mailbox (Business Settings → E-mail). When there is no mailbox or no e-mail address, the Owner gets a notification to reset the password. Super Admin codes use the server's mailbox: set `Email:Platform:Host`, `Port`, `Security`, `UserName`, `FromAddress` and `FromName`, and keep `Email:Platform:Password` in user-secrets or an environment variable. See [ADR 0014](docs/adr/0014-forgot-password.md).
>
> **Shared stock and own sales.** Every user sees and sells all of the business's stock by default (permission `inventory.all_branches`; set it to Deny for a user to keep them to their ticked branches). Reports and the dashboard show **Everyone** or **Only mine** for Owner, Manager and Accountant (`reports.all_users`); everyone else sees only their own sales. See [ADR 0015](docs/adr/0015-shared-stock-and-own-sales.md).

Health: `GET /health/live` (process up) and `GET /health/ready` (database reachable; 503 otherwise). API info: `GET /api/v1/system/info`.

## Build and test

```powershell
dotnet build backend/Inventory.slnx -c Release
```

```powershell
dotnet test --solution backend/Inventory.slnx -c Release
```

```powershell
npm run typecheck; npm run lint; npm run test; npm run build
```

```powershell
pwsh scripts/check-licenses.ps1
```

```powershell
npm run licenses
```

## Full stack with Docker

```powershell
Copy-Item deploy/.env.example deploy/.env   # then set POSTGRES_PASSWORD
```

```powershell
docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build
```

Caddy serves the web app and proxies `/api`, `/health` and `/openapi` to the API on `https://localhost` (or on your domain, with automatic HTTPS, when `SITE_ADDRESS` is set).

The database tests (tenant isolation, products, the 50,000-product search timing) run against a throwaway PostgreSQL in Docker (Testcontainers); without Docker Desktop they are skipped. To see the search timings, set `$env:IMS_PERF_REPORT = "$PWD\perf.txt"` before `dotnet test`.

## Where things are

- **Uploaded files** (product pictures) are stored under `Storage:Root`, by default `App_Data/files` next to the API (ignored by git). Back this folder up together with the database.
- **Permissions and features:** [docs/permissions.md](docs/permissions.md).
- **Decisions taken while building** (and where the code differs from the design): [docs/adr](docs/adr).

## Rules that apply to every change

- The tenant always comes from the authenticated token, never from a request field.
- Stock changes only through the stock posting service, always with a ledger row.
- Issued invoices and ledgers are never deleted or edited: cancel or reverse them.
- New dependencies must pass the licence allow-list (`docs/licenses/allowed-licenses.json`).
- Schema changes happen only through EF Core migrations.
