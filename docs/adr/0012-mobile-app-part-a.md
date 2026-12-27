# ADR-0012: Mobile app, part A (online)

- **Status:** Accepted
- **Date:** 2026-12-27
- **Deciders:** project owner, Claude

## Context

Phase 9 brings the Expo app from a Phase 0 health check to a working app. The owner split it in two: part A works
online against the same `/api/v1` as the web app; part B adds offline billing and sync (docs/design/05-offline-sync.md).
Part A covers sign-in, the dashboard, products and stock, billing (barcode scan, UPI QR, sending the bill), customers
and payments.

Before this change any business user could sign in with `clientType: "mobile"`: the server did not check the
**Mobile Application** feature (`MOBILE_APP`) or the `mobile.use` permission. The master prompt requires feature and
permission checks on the server, never only in the client.

## Decision

**Server gate.**

- A mobile sign-in (and every mobile refresh) succeeds only for a business user whose effective permissions contain
  `mobile.use`. Effective permissions are already filtered by the business's effective features, so this one check
  also covers `MOBILE_APP`.
- Super Admins are refused (`403 mobile_not_allowed`). *Changed by ADR 0016: a Super Admin with two-factor sign-in may use the phone, with a short session.*
- The check runs after the password and the two-factor code, so a mobile attempt never confirms a password on its own.
- Access tokens issued to the app carry `ctp=mobile`. `TenantContextMiddleware` re-checks `mobile.use` on every
  request from such a token (the cached permission set, keyed by the tenant context version), except `/api/v1/auth`,
  so the app can still sign out.
- When the Super Admin switches the feature off, or the Owner denies `mobile.use`, open mobile sessions stop working
  straight away. Web sessions are not affected, and no data is touched.

**App.**

- *Tokens:* the refresh token lives in `expo-secure-store` (Android Keystore / iOS Keychain); the access token lives
  in memory only.
- *Refresh:* one refresh runs at a time, because refresh tokens rotate.
- *Ending the session:* `mobile_not_allowed`, `tenant_inactive` or `user_inactive` from any request ends the session
  and shows the server's message on the sign-in screen. Signing out clears every cached screen and the bill in
  progress.
- *Same rules as the web:* bill totals use the shared `calculateBill`, the same maths as the server. Bills and
  payments carry a `clientTransactionId`, so a retry is saved once. Walk-in, credit-limit and change rules match the
  web billing screen. The server still validates everything.
- *Shared code:* the UPI link and the WhatsApp message texts moved from the web app to `packages/shared`
  (`messages.ts`, `format.ts`), and the web files re-export them.
- *Sending:* when the business's WhatsApp or e-mail is connected, the app asks the server to send. Otherwise WhatsApp
  opens on the phone with the message typed in (ADR 0009).
- *Screens shown:* a tab appears only when the business has the feature and the user the permission. The server
  checks again on every call.

**Dependencies** (all MIT, versions chosen by `expo install` for SDK 58):

- `@react-navigation/*`, `react-native-screens`, `react-native-safe-area-context` (navigation);
- `expo-secure-store` (tokens);
- `expo-camera` (barcode scanning; camera only, no microphone); `expo-constants` (the dev server address);
- `react-native-svg` (drawing);
- `@tanstack/react-query` and `bwip-js` (already used by the web).

The QR code uses the plain `bwip-js/browser` build: its React Native build needs `react-zlib-js` (and brotli, fzstd
and pako) only for PNG output, which the app does not use.

**Development.** A new **phone** launch profile binds the API to `http://*:5080`, so a phone on the same Wi-Fi can
reach it, and sets `IMS_START_PHONE_APP=true`. A Development-only hosted service (`PhoneAppLauncher`) then opens a
window running `npm run start` in `mobile/`, with `EXPO_PUBLIC_API_URL` set to the PC's Wi-Fi address (the adapter with a
gateway), unless Expo already listens on port 8081. F5 starts the phone app the way the **http** profile starts the web
app. Without the variable, the app uses the address of the PC serving it to Expo Go (`expo-constants` `hostUri`, port 5080).
The usual **http** profile stays on localhost.

## Consequences

- Test helpers now sign in as `web` by default. Tests that need a mobile refresh token use `MobileLoginAsync`. Five
  new tests in `MobileAccessTests` cover the gate.
- `react-native-svg` brings `css-select` → `css-what`/`domutils`, which have open advisories about deeply nested
  input. The app only gives it SVG that it draws itself, so the risk is low; revisit when react-native-svg updates.
- Still not on the phone: stock changes, reports, settings and users; they stay on the web app. Offline billing,
  device registration (`devices.manage`) and per-device invoice series are part B.
- There is no automated UI test for the app yet. Part A is checked by the type checker, lint, the Android bundle
  export and the server tests.
