# ADR 0003: npm workspaces instead of pnpm; oxlint instead of ESLint

- **Status:** Accepted
- **Date:** 2026-12-26
- **Phase:** 0

## Context

The design (docs/design/08-dependencies-licenses.md) planned pnpm for the JavaScript monorepo (web, mobile, `packages/shared`) and ESLint + Prettier for linting.

During Phase 0:

- Node.js 26 LTS no longer ships **corepack**, the usual way to get a pinned pnpm with no global install. Installing pnpm would add one more global tool every developer and CI runner must set up.
- Expo and Metro have long-standing rough edges with pnpm's symlinked `node_modules`. They work best with a hoisted layout, which npm gives by default.
- The current `create-vite` React + TypeScript template ships **oxlint** (MIT, from the oxc project) rather than ESLint. It is fast, needs no plugin set-up, and covers the React hooks and fast-refresh rules we need.

## Decision

1. Use **npm workspaces** (built into npm, which ships with Node) for `packages/*`, `web` and `mobile`. One root `package-lock.json`; CI uses `npm ci`.
2. Pin **React to Expo's exact version** with root `overrides`, so web and mobile share one React copy. A second copy breaks hooks.
3. Use **oxlint** with `--deny-warnings` for the web app. Formatting follows `.editorconfig`; a formatter can be added later if diffs get noisy.
4. Check the licences of shipped npm packages with a small, dependency-free script (`scripts/check-npm-licenses.mjs`) against the same allow-list as NuGet. It writes `docs/licenses/THIRD-PARTY-NPM.md`.

## Consequences

- Nothing to install beyond Node.js. `npm install` at the repo root sets up every workspace.
- npm's hoisting allows "phantom" imports of undeclared packages. Each workspace must list what it imports; code review and typecheck catch most slips.
- Upgrading React on the web app is tied to the Expo SDK's React version. This is acceptable because both apps share `@ims/shared`.
- If pnpm becomes attractive again (for example, corepack returns, or disk use matters), switching is mechanical: add `pnpm-workspace.yaml` and replace the lockfile.
