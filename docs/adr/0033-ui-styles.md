# ADR 0033: Five UI styles (Flat, Soft, Glass, Liquid glass, Bento)

- Status: accepted
- Date: 2027-01-02

## Context

The owner asked for a more interactive, lighter look, saw samples of neumorphism, glassmorphism, "liquid glass" and a
bento grid, and asked for all of them as choices that apply to every screen of every side: the website, the phone in
server mode (online and offline) and the phone-only shop (owner's phone, staff phones, the host side).

The phone app must stay small and cool: no new library, no live blur, nothing that moves (see the mobile polish rules).

## Decision

One **style** choice with five values, the same names on the website and the phone:

| Style | Surfaces | Page behind |
|---|---|---|
| Flat (default) | solid card, thin line | plain colour |
| Soft | card in the page colour, a dark and a light shadow; text boxes pressed in (inset shadows) | one soft grey |
| Glass | see-through card, white edge | linear wash of the chosen colour |
| Liquid glass | clearer card, bright top edge (inset highlight) and a soft glow | three radial colour glows |
| Bento | solid card, no line, rounder; Home, Reports and More (phone) and the Dashboard (web) show key figures as a tile grid, the first tile big | slightly darker page |

It works with every colour, with Light and Dark, and with the text sizes.

**Phone** (`mobile/src/theme.ts`): `Look` gains `style`, saved with the rest of the look in SecureStore (`ims.look`;
an old saved look reads as Flat). `takeChoice()` merges the style's colours and corner sizes; new helpers
`surface('card' | 'small' | 'inset')`, `fieldSurface()` and `backdrop()` give each `sheet()` style its surface, and
`stylePreview()` draws the choice tiles. Shadows use React Native's own `boxShadow` and the page wash its own
`backgroundImage` gradients (new architecture, RN 0.88), so there is no library and no blur. Headers, the tab bar,
bottom sheets and pop-ups use the always-solid `bar` and `solid` colours. The shared components (ui.tsx, MoreKit,
Bento.tsx) and the screens' own card boxes follow the style, so every screen does. The choice is on More → App →
**Style and colours** (the old Colour and text size page), applied at once by `setLook()` with no restart.

**Website** (`web/src/lib/theme.ts`, `index.css`): a `uiStyles` list and `ims.style` in localStorage, beside the
colour theme; a style other than Flat sets `data-style` on `<html>` before the first draw. Unlayered CSS rules restyle
everything with `bg-card` (cards, tables, sidebar, top bar, text boxes, outline buttons); pop-ups and dialogs stay
solid. The choice is on My account → **Style**, next to Appearance. No `backdrop-filter`: dialogs are drawn inside the
page, and a blurred box would become their containing block.

Each phone and each browser keeps its own style (like the colour theme); it is not saved on the server.

## Consequences

- Every screen follows without per-screen work; a new screen gets the style by using `Card`, `surface()` or `bg-card`.
- Glass styles are lighter than real frosted glass (no blur) but cost nothing to draw; the washes are smooth, so the
  missing blur hardly shows.
- The web rules are keyed on `bg-card`; a box drawn with another background stays Flat.
- The phone texts have Telugu and Hindi words; the web Style card is English like the Appearance card.
