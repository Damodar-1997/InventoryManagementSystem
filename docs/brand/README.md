# Brand: the SIMS logo

`sims-logo.png` (1024 px) is the app's logo, given by the owner on 2026-12-30. Every icon and logo is made from it:

| File | Size | Where it shows |
|---|---|---|
| `mobile/assets/icon.png` | 1024 px | Phone app icon (Expo makes every launcher size from it) |
| `mobile/assets/android-icon-foreground.png` | 512 px, logo at 72% | Android round/shaped icon, inside the safe circle |
| `mobile/assets/android-icon-background.png` | 512 px, navy `#001330` | Behind it (same navy as the logo's edge) |
| `mobile/assets/favicon.png` | 48 px | The phone app run in a browser |
| `mobile/assets/logo.jpg` | 240 px | Phone sign-in and start screens (`mobile/src/AppLogo.tsx`) |
| `web/public/favicon-32.png`, `icon-192.png` | 32, 192 px | Browser tab |
| `web/public/apple-touch-icon.png` | 180 px | "Add to home screen" on a phone |
| `web/public/logo.jpg` | 160 px | Web sign-in page and sidebar (`web/src/components/AppLogo.tsx`) |
| `web/public/login-art.webp` | 1448 × 1086, 180 KB | Left side of the web sign-in pages on a wide screen (the owner's design, given 2026-12-30; its words are in English only). Not in the phone app: the phone draws a navy-teal band instead (`mobile/src/BrandHeader.tsx`) |

A business's own logo (Business Settings) still shows in the web sidebar in place of the app logo.

To change the logo: replace `sims-logo.png` with a new square picture and make the sizes above again from it (the
logos are JPEG, as the picture has a solid background; the icons are PNG). Android 13's themed (one-colour) icons are
not used: the phone shows the full-colour icon.
