# ADR 0024: Dark mode and large text chosen when the app starts

**Status:** Accepted (2026-12-30), changed the same day: a new look no longer restarts the app (see "Update" below).
Built; not yet tried on real phones.
**Design:** [docs/design/06-ui-navigation.md §6.4](../design/06-ui-navigation.md).

## Context

The phone app should offer dark colours and bigger text (the last step of the mobile UI plan). Every screen's styles
are made once with `StyleSheet.create`, reading fixed colours and sizes from `theme.ts` (29 style files, about 260
colour uses). The owner asked that the app stay small, smooth and easy on the battery.

Ways to do it:

1. **A theme in React context**, with every style made inside the component (`useStyles()`): the look can change at
   once, but every screen has to be rewritten, and styles are made again on every change.
2. **Native colour resources** (Android `values-night`, iOS dynamic colours): no JavaScript cost, but a config plugin
   and native code we cannot build or test on the development PC.
3. **Choose the look once, when the app starts**: read the choice before any screen module runs, then make every
   style with those values. Changing it starts the app again.

## Decision

Option 3.

- The choice (`{ theme: system | light | dark, text: normal | large | larger }`) is kept in SecureStore under
  `ims.look`. `theme.ts` reads it with the **synchronous** `SecureStore.getItem` when the module is first loaded,
  which is before any screen's styles are made, and picks the light or dark palette (`colors`).
- "Same as phone" uses `Appearance.getColorScheme()` at start. A chosen Light or Dark is also given to
  `Appearance.setColorScheme`, so the phone's own calendar and dialogs match.
- `sheet()` in `theme.ts` replaces `StyleSheet.create` everywhere: it multiplies every `fontSize` and `lineHeight` by
  the text size (1, 1.15 or 1.3). Text sizes written outside a sheet use `textSize()`. The phone's own font size still
  applies on top.
- Navigators get `navTheme` (headers, tab bar), and the status bar is light on dark.
- **More → Look** saves the choice and starts the app again with `reloadAppAsync` from `expo` (no new package). The
  card says first that a bill not saved yet is lost.

## Consequences

- No extra work while the app runs: no context re-renders, no restyling, no new native code or package.
- A change of the look needs the app to start again (about a second). With "Same as phone", a change of the phone's
  dark mode shows the next time the app is opened, not at once.
- New screens must use `sheet(() => ({ ... }))` (not `StyleSheet.create`) and colours from `colors`, never fixed hex values, so they
  follow the look. The few fixed colours left are on purpose: the toast bar (always dark), camera backgrounds (black)
  and product picture boxes (white, behind photos).

## Update (2026-12-30): the new look shows without a restart

The owner found that Apply kept spinning: `reloadAppAsync` does nothing where the app is not a plain `ReactActivity`
(Expo Go), and a restart is slow anyway (every part starts again; offline, the shop opens its data again). Now:

- `sheet()` takes a function: `sheet(() => ({ ... }))`. It runs once at start as before, and again when the look
  changes, into the **same** object, so `styles.x` stays valid. `live(() => ...)` does the same for the few other
  values made at start (`navTheme`, `tabBarBase`, Home's mark colours). `colors` is one object whose values are
  replaced; `look`, `isDark` and `textScale` are live exports.
- `setLook` saves the choice, works out the colours, runs every `sheet`/`live` again (about 35 small functions)
  and raises a look number. `LookNavigation` (every NavigationContainer) and the toasts use it as `key`, so the
  screens are drawn again with the new styles; the container gets its last navigation state back, so the person stays
  on the same screen. Providers above it (sign-in, shop session, the bill being made) are not touched.
- Still no work while the app runs: nothing listens, nothing re-renders, until the person taps Apply.
- New code: a sheet is `sheet(() => ({ ... }))`; a value made outside a component from `colors` or `textSize`
  goes through `live()`.
