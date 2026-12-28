# Hand-over: Smart Inventory Management System

**For a new Claude session.** Read this file first, then `README.md` and the ADRs in `docs/adr`. It says what the
project is, how the owner of the project likes to work, what is done and what comes next.

Written 2026-12-28.

---

## 1. What the project is

A multi-tenant inventory and billing app (SaaS) for small Indian businesses: shops, distributors and warehouses.
Each business (tenant) has its own products, stock, bills, customers and users. The app owner (Super Admin) runs
the platform: businesses, plans and feature switches.

| Part | Technology | Folder |
|---|---|---|
| API | ASP.NET Core Web API on .NET 10, EF Core, ASP.NET Identity + JWT, Clean Architecture | `backend/` |
| Database | PostgreSQL 17, row-level security (RLS) | migrations in `backend/src/Inventory.Infrastructure/Persistence/Migrations` |
| Website | React + TypeScript + Tailwind (Vite) | `web/` |
| Phone app | React Native, Expo SDK 58 (Expo Go) | `mobile/` |
| Shared code | Types, bill maths, formats, languages | `packages/shared/` |
| Guides | Simple-English user guides (Markdown → Word/PDF) | `docs/user-guide/` |
| Decisions | Architecture Decision Records 0001–0019 | `docs/adr/` |
| Design | Design documents and the roadmap | `docs/design/` (roadmap: `07-roadmap.md`) |
| Licences | Licence inventory of every dependency | `docs/licenses/` |

Backend projects: `Inventory.Domain` (rules, no EF), `Inventory.Application` (contracts, interfaces),
`Inventory.Infrastructure` (EF, Identity, services), `Inventory.API` (minimal-API endpoints), `Inventory.Shared`
(results, error codes). Tests: `backend/tests/` (domain unit tests and integration tests against a real PostgreSQL in
Docker, using Testcontainers).

---

## 2. How the project owner likes to work (important)

- **One phase or feature at a time.** Build it, check it, then wait. The owner tests it themselves.
- **Commit only when the owner says "commit it".** Never push: the owner pushes from Visual Studio (Git → Push).
  - Branch: `Sprint01_2026`.
  - Write the commit message to a file and use `git commit -F <file>`.
  - Stage with `git add -A -- . ':!.claude'`: the `.claude/` folder is never committed.
  - End the message with the co-author line your setup asks for.
- **How-to answers: plain numbered steps, no commands.** The owner runs everything from **Visual Studio with F5**.
  The **"phone"** launch profile starts the API and the Expo server for the phone app. Asked for steps, answer
  "1. Open … 2. Click …", not terminal commands.
- If a command is really needed, the owner uses **Command Prompt (cmd)**. Give `set X=...` syntax and say which folder.
- **User guides in very simple English** (`docs/user-guide/`): short sentences and common words, because many readers
  have little English. After changing a guide, rebuild the Word/PDF copies:
  `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-user-guide.ps1`
- Write an **ADR** in `docs/adr/` for each new feature or design choice; copy the format of 0018 or 0019.
- **Never run prettier**: it would reformat the whole code base.
- Use **they/them** for people in text and docs.
- **Never type the owner's passwords.** The Super Admin password is in .NET user-secrets. Never commit secrets.
- The web design follows the owner's own admin design (Stitch). New screens reuse its tokens and components in
  `web/src/components/ui`.
- **Free and open-source dependencies only** (MIT, Apache-2.0, PostgreSQL and similar). Check the licence before
  adding anything, and update `docs/licenses/`.

---

## 3. Rules from the owner's master prompt (must always hold)

- Never allow one tenant to access another tenant's information.
- Never trust a TenantId supplied by the frontend. Derive the tenant from the signed-in user on the backend.
- Never depend only on frontend visibility: the server checks every permission and feature.
- Disabling a feature must never delete its data. Feature management is separate from user permissions.
- Never change stock without transaction history. Billing and stock operations are atomic. Prevent duplicate
  transactions.
- Never permanently delete issued invoices: cancel and reverse instead. Never silently overwrite stock, money or
  offline transactions.
- Validate every business operation on the server. Do not hardcode TenantIds. Never put secrets in frontend code.

How the code does this:
- Every tenant table has `tenant_id`. EF query filters and PostgreSQL RLS both filter by the tenant in the token.
- Database roles: migrations run as the owner. Tenant requests use `ims_app` (RLS applies, no DELETE on business
  tables). Platform work uses `ims_platform` (BYPASSRLS).
- Permissions and features are cached per tenant by a context version. Any change to roles, permissions or features
  must bump it (`BumpContextAsync` in `UserAdminService`).

---

## 4. Checks to run before saying something is done

| Area | Commands (from the folder named) |
|---|---|
| Server | `backend`: `dotnet build Inventory.slnx -c Release`, then `dotnet test Inventory.slnx -c Release --no-build`. One class: add `-- --filter-class "*RoleTests"`. Needs **Docker Desktop running** (test database). |
| Website | `web`: `npm run typecheck`, `npm run lint`, `npx vitest run`, `npm run build` |
| Shared | `packages/shared`: `npx vitest run`, `npx tsc --noEmit` |
| Phone | `mobile`: `npx tsc --noEmit`, `npm run lint`, `npm run bundle:check`, then delete the `dist-check` folder |

New database change (EF migration), from `backend`:
`dotnet ef migrations add <Name> -p src/Inventory.Infrastructure -s src/Inventory.Infrastructure --configuration Release -o Persistence/Migrations`
(The startup project must be Infrastructure: the API project has no EF Design package.)

Windows notes:
- Close the running app in Visual Studio before a Release build, or files are locked.
- Backend C# files use LF line endings.
- Node may need `C:\Program Files\nodejs` added to PATH in a new shell.
- On 2026-12-28, after a Windows update, Windows started refusing to run some programs ("EPERM"): Git Bash, the
  native TypeScript `tsc.exe` in `packages/shared`, and the Hermes compiler in `bundle:check`. PowerShell, `dotnet`,
  `npm` and the website checks still worked.
- Docker Desktop must be running for the database and the server tests.

---

## 5. What is built

- **Phases 0–3:** tooling, foundation (tenants, users, roles, permissions, features, audit log), products,
  inventory (stock ledger, batches, expiry, counts, transfers).
- **Phase 5 part A:** customers, billing counter, invoices, payments, GST, UPI QR, share by WhatsApp/e-mail.
- **Phase 7:** dashboard, reports, notifications, exports (Excel/PDF). Businesses send WhatsApp messages through
  their own Meta Cloud API account, and e-mail through their own mailbox.
- **Phase 9:** the phone app, with offline billing and sync, and picture tiles. Not yet tried on a real phone.
- **Super Admin:** dashboard, businesses (create, approve, suspend), plans, feature switches, usage, system page.
  Also on the phone.
- **Accounts:** forgot password (e-mail code or the Owner resets it), show/hide password.
  - Two-factor sign-in (authenticator app): optional for everyone, with an on/off switch, 10 backup codes, and
    moving to a new phone (ADR 0017).
- **Shared stock / own sales:** `inventory.all_branches` and `reports.all_users` (ADR 0015).
- **Business's own roles (ADR 0018):** menu **Roles** on the website. The Owner makes roles from departments, each
  set to No access, View only or Full access, or picks single permissions.
  - Built-in roles can only be copied, not changed.
  - A role cannot give more than the person making it has.
  - Delete works only when no user has the role, and it archives the role instead of removing it.
  - Permissions of features that are switched off are kept.
- **Languages, stage 1 (ADR 0019):** English, Telugu and Hindi, chosen per user and saved on the server.
  - Pickers: the top bar, sign-in and My account on the website; sign-in and More on the phone.
  - Translated so far: sign-in, menus, My account headings, the paging bar; on the phone, tabs, titles, Home and More.
  - Stage 2 (billing, also not committed): the web billing counter, payment, saved bill, sending a bill, UPI QR; the
    phone's New bill, bill, Payment, saved bill, Recent bills and choosing a customer. The printed bill and the
    WhatsApp/e-mail text to the customer stay in English on purpose (ADR 0019).
  - Word lists: `packages/shared/src/i18n/te.ts` and `hi.ts`, with the English text as the key.

**Git state on 2026-12-28:** latest commit `1533997` (two-factor and the rename). Role management and languages
stage 1 are **not committed yet**: they wait for the owner's "commit it". Run `git status` to check.

---

## 6. What comes next

1. **Languages, next stages.** Wrap texts in `t('…')` (web: `useT()` from `@/lib/i18n`; phone: `useT()` from
   `src/i18n`) and add the same keys to both `te.ts` and `hi.ts`. A shared test checks that both lists have the same
   keys and `{places}`.
   - Order: ~~billing (web and phone)~~ (done), products and stock, customers and payments (with the web invoice
     list and invoice page), then the rest.
   - Later: translated words for common server error codes.
   - Have a native speaker check the translations.
2. **Roles on the phone** (only the website can make roles now), and more of the business owner's tools on the phone.
3. **Roadmap:** Phase 4 (purchases, suppliers), Phase 5 part B (quotations, sales orders, returns), Phase 6
   (finance), Phase 8 (branches and warehouses screens). See `docs/design/07-roadmap.md`.
4. **Ask the owner first:** whether to change the authenticator app label from "Inventory" to the new app name.
   Existing phones would show the old name until two-factor is set up again.
5. Try the phone app on a real Android phone (Phase 9 was tested only in Expo Go on the PC network).

---

## 7. Where to look in the code

| Topic | Place |
|---|---|
| Permissions and built-in roles | `backend/src/Inventory.Domain/Authorization/` (`PermissionCatalog`, `SystemRoles`, `RoleAssignmentRules`) |
| Features and plans | `backend/src/Inventory.Domain/Features/` |
| Users and roles service | `backend/src/Inventory.Infrastructure/Administration/UserAdminService*.cs` |
| Sign-in, two-factor | `backend/src/Inventory.Infrastructure/Identity/AuthService*.cs` |
| Endpoints | `backend/src/Inventory.API/Endpoints/` |
| Web menu and routes | `web/src/app/navigation.ts`, `web/src/app/router.tsx` |
| Web screens | `web/src/features/<area>/` |
| Phone screens | `mobile/src/screens/`, navigation in `mobile/src/RootNavigator.tsx` |
| Languages | `packages/shared/src/i18n.ts`, `web/src/lib/i18n.ts`, `mobile/src/i18n.ts` |
| User guides | `docs/user-guide/user-manual.md` (numbered tasks), `docs/user-guide/app-guide.md` (every screen) |
