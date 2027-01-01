import * as SecureStore from 'expo-secure-store'
import { useSyncExternalStore } from 'react'
import { Appearance, StyleSheet } from 'react-native'

/**
 * Colours and sizes of the mobile app (docs/design/06-ui-navigation.md §6.4): light or dark, with one of four
 * colours taken from the web app's themes (Classic Blue, Emerald, Saffron, Royal Purple).
 *
 * The look (light or dark, the colour and the text size) is read from the phone before any screen is drawn, and every
 * style is made with it. Nothing is re-coloured while the app runs, so dark mode and large text cost no battery. A new
 * choice (setLook) makes every style again at once and draws the open screens again, on the same screen: no restart.
 */

export type ThemeChoice = 'system' | 'light' | 'dark'
export type TextChoice = 'normal' | 'large' | 'larger'
/** The main colour of buttons, links, the Home card and the Bill button. */
export type AccentChoice = 'blue' | 'green' | 'orange' | 'purple'
export const accentChoices: readonly AccentChoice[] = ['blue', 'green', 'orange', 'purple']
/**
 * How surfaces look (the same on the website): Flat (plain cards with a line), Soft (neumorphism: raised and pressed
 * with two soft shadows), Glass (see-through cards over a colour wash), Liquid glass (clearer glass with a bright top
 * edge over colour glows) and Bento (borderless rounded tiles; Home, Reports and More become a tile grid). No blur and
 * no extra library: shadows and gradients are drawn by React Native itself.
 */
export type StyleChoice = 'flat' | 'soft' | 'glass' | 'liquid' | 'bento'
export const styleChoices: readonly StyleChoice[] = ['flat', 'soft', 'glass', 'liquid', 'bento']
export interface Look {
  theme: ThemeChoice
  text: TextChoice
  accent: AccentChoice
  style: StyleChoice
}

const lookKey = 'ims.look'

function readLook(): Look {
  try {
    const saved = JSON.parse(SecureStore.getItem(lookKey) ?? '{}') as Partial<Look>
    return {
      theme: saved.theme === 'light' || saved.theme === 'dark' ? saved.theme : 'system',
      text: saved.text === 'large' || saved.text === 'larger' ? saved.text : 'normal',
      accent: accentChoices.includes(saved.accent as AccentChoice) ? (saved.accent as AccentChoice) : 'blue',
      style: styleChoices.includes(saved.style as StyleChoice) ? (saved.style as StyleChoice) : 'flat',
    }
  } catch {
    return { theme: 'system', text: 'normal', accent: 'blue', style: 'flat' }
  }
}

const light = {
  primary: '#0037b0',
  /** The SIMS navy of the logo (top card on Home, the round Bill button). */
  navy: '#0b1f4d',
  primarySoft: '#e8eefc',
  text: '#1a1b23',
  muted: '#5f6270',
  border: '#d5d7e2',
  background: '#f5f6fa',
  card: '#ffffff',
  success: '#1e7a46',
  successSoft: '#e6f4ec',
  warning: '#b45309',
  warningSoft: '#fff4e5',
  danger: '#b42318',
  dangerSoft: '#fde8e8',
  /** Text and icons on a coloured button (stays white in dark mode). */
  white: '#ffffff',
  /** The bars of the Home chart. */
  chart: '#b9c8f2',
  /** Loading placeholders. */
  skeleton: '#e3e6ef',
  /** What a screen paints behind its cards (see-through in Glass and Liquid glass, where the colour wash shows). */
  screen: '#f5f6fa',
  /** Always solid: sheets from the bottom, pop-ups and small boxes that must hide what is under them. */
  solid: '#f5f6fa',
  /** Always solid: the headers and the tab bar. */
  bar: '#ffffff',
}

/** Dark: dark grey surfaces (not pure black), lighter text, and the same blues a little brighter. */
const dark: typeof light = {
  primary: '#3b6ef0',
  navy: '#13285e',
  primarySoft: '#1b2747',
  text: '#e9eaf1',
  muted: '#a2a5b3',
  border: '#33364a',
  background: '#0f1117',
  card: '#1a1c25',
  success: '#2f9e5f',
  successSoft: '#13291d',
  warning: '#e8913a',
  warningSoft: '#33240f',
  danger: '#e5484d',
  dangerSoft: '#3a1719',
  white: '#ffffff',
  chart: '#2c3f73',
  skeleton: '#262938',
  screen: '#0f1117',
  solid: '#0f1117',
  bar: '#1a1c25',
}

type AccentColours = Pick<typeof light, 'primary' | 'navy' | 'primarySoft' | 'chart'>

/**
 * The four colours, light and dark. Light ones are the web themes' primary and accent; the deep shade is for the Home
 * card and the round Bill button (white text on it). Dark ones are a little brighter, still dark enough for white text.
 */
export const accents: Record<AccentChoice, { light: AccentColours; dark: AccentColours }> = {
  blue: {
    light: { primary: light.primary, navy: light.navy, primarySoft: light.primarySoft, chart: light.chart },
    dark: { primary: dark.primary, navy: dark.navy, primarySoft: dark.primarySoft, chart: dark.chart },
  },
  green: {
    light: { primary: '#00695c', navy: '#00332c', primarySoft: '#dcefe6', chart: '#9fd6c8' },
    dark: { primary: '#1d8a7c', navy: '#0b3a34', primarySoft: '#12302b', chart: '#1f5a52' },
  },
  orange: {
    light: { primary: '#c2410c', navy: '#5a1d05', primarySoft: '#fde9d7', chart: '#fdc9a3' },
    dark: { primary: '#d9661c', navy: '#4a1c08', primarySoft: '#34210f', chart: '#6b3a1c' },
  },
  purple: {
    light: { primary: '#6d28d9', navy: '#2e1065', primarySoft: '#ede4fb', chart: '#cdb8f7' },
    dark: { primary: '#8b5cf6', navy: '#2b1660', primarySoft: '#261a40', chart: '#4a3580' },
  },
}

/** The look in use now. */
export let look: Look = readLook()
/** True while the app is dark. */
export let isDark = false
/** How much bigger text is: Normal, Large, Larger. The phone's own font size still applies on top. */
export let textScale = 1

const current = { ...light }
/** The colours in use now (the same object for the whole run; its values change with the look). */
export const colors: Readonly<typeof light> = current

/** Works out isDark, the colours and the text size from `look`, and tells the phone's own parts (calendar, keyboard). */
function takeChoice() {
  try {
    // 'unspecified' first, so "Same as phone" reads the phone's own setting, not an earlier choice of the app.
    Appearance.setColorScheme(look.theme === 'system' ? 'unspecified' : look.theme)
  } catch {
    // An old phone without it: only the app's own screens change.
  }
  isDark = look.theme === 'dark' || (look.theme === 'system' && Appearance.getColorScheme() === 'dark')
  Object.assign(current, isDark ? dark : light, accents[look.accent][isDark ? 'dark' : 'light'])
  Object.assign(current, styleColours(look.style, isDark))
  Object.assign(radius, radii[look.style])
  textScale = look.text === 'larger' ? 1.3 : look.text === 'large' ? 1.15 : 1
}

/** The colours a style changes (the rest come from light or dark and the chosen colour). */
function styleColours(style: StyleChoice, dark: boolean): Partial<typeof light> {
  switch (style) {
    case 'soft':
      // One soft grey for the screen and the cards: the shadows make the shape. Lines are only a shade darker.
      return dark
        ? { background: '#262a33', screen: '#262a33', solid: '#262a33', card: '#262a33', bar: '#262a33', border: '#343946', skeleton: '#30343e' }
        : { background: '#e6e9ef', screen: '#e6e9ef', solid: '#e6e9ef', card: '#e6e9ef', bar: '#e6e9ef', border: '#d3d8e1', skeleton: '#d9dde5' }
    case 'glass':
      return dark
        ? { screen: 'transparent', card: 'rgba(255,255,255,0.08)', border: 'rgba(255,255,255,0.16)', solid: '#141a33', bar: '#141a33', skeleton: 'rgba(255,255,255,0.10)' }
        : { screen: 'transparent', card: 'rgba(255,255,255,0.58)', border: 'rgba(255,255,255,0.85)', solid: '#eef0fb', bar: '#f4f5fd', skeleton: 'rgba(255,255,255,0.55)' }
    case 'liquid':
      return dark
        ? { screen: 'transparent', card: 'rgba(255,255,255,0.07)', border: 'rgba(255,255,255,0.22)', solid: '#10142a', bar: '#10142a', skeleton: 'rgba(255,255,255,0.10)' }
        : { screen: 'transparent', card: 'rgba(255,255,255,0.45)', border: 'rgba(255,255,255,0.92)', solid: '#eef2fb', bar: '#f3f6fd', skeleton: 'rgba(255,255,255,0.6)' }
    case 'bento':
      return dark
        ? { background: '#0b0d13', screen: '#0b0d13', solid: '#0b0d13', card: '#1a1d27', border: '#1a1d27' }
        : { background: '#eceff5', screen: '#eceff5', solid: '#eceff5', card: '#ffffff', border: '#ffffff' }
    default:
      return {}
  }
}

const radii: Record<StyleChoice, { sm: number; md: number; lg: number }> = {
  flat: { sm: 8, md: 12, lg: 16 },
  soft: { sm: 12, md: 18, lg: 22 },
  glass: { sm: 12, md: 18, lg: 22 },
  liquid: { sm: 14, md: 22, lg: 28 },
  bento: { sm: 12, md: 20, lg: 24 },
}

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const

/** Corner sizes. They grow with the style (Liquid glass is the roundest), so they are read when a style is made. */
export const radius = { sm: 8, md: 12, lg: 16 }
takeChoice()

type Surface = 'card' | 'small' | 'inset'
type Colours = typeof light
type SurfaceStyle = { backgroundColor: string; borderWidth: number; borderColor: string; boxShadow?: string }

/**
 * A surface in the chosen style, for sheet() styles: `card` (a card or a group of rows), `small` (a chip, tile or
 * button that stands out a little) and `inset` (a pressed-in place: a text box, a switch of choices, an icon box).
 */
export function surface(kind: Surface): SurfaceStyle {
  return surfaceOf(kind, look.style, isDark, current)
}

/** A text box or search box: pressed in for Soft, a box with a line for the other styles. */
export function fieldSurface(): SurfaceStyle {
  if (look.style === 'soft') return surface('inset')
  const glassy = look.style === 'glass' || look.style === 'liquid'
  return { backgroundColor: glassy ? surface('inset').backgroundColor : current.card, borderWidth: 1, borderColor: look.style === 'bento' ? current.background : current.border }
}

function surfaceOf(kind: Surface, style: StyleChoice, night: boolean, c: Colours): SurfaceStyle {
  switch (style) {
    case 'soft': {
      const [darkShade, lightShade] = night ? ['#1b1e25', '#313641'] : ['#c3c8d1', '#ffffff']
      if (kind === 'inset') return { backgroundColor: c.card, borderWidth: 0, borderColor: 'transparent', boxShadow: `inset 3px 3px 6px ${darkShade}, inset -3px -3px 6px ${lightShade}` }
      const [d, b] = kind === 'card' ? [6, 12] : [3, 7]
      return { backgroundColor: c.card, borderWidth: 0, borderColor: 'transparent', boxShadow: `${d}px ${d}px ${b}px ${darkShade}, -${d}px -${d}px ${b}px ${lightShade}` }
    }
    case 'glass':
      if (kind === 'inset') return { backgroundColor: night ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.45)', borderWidth: 1, borderColor: c.border }
      return { backgroundColor: c.card, borderWidth: 1, borderColor: c.border }
    case 'liquid':
      if (kind === 'inset') return { backgroundColor: night ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.5)', borderWidth: 1, borderColor: c.border }
      return {
        backgroundColor: c.card,
        borderWidth: 1,
        borderColor: c.border,
        // The bright top edge of thick glass, and a soft glow under it.
        boxShadow: night ? 'inset 0px 1px 0px rgba(255,255,255,0.28), 0px 8px 20px rgba(0,0,0,0.35)' : 'inset 0px 1px 0px rgba(255,255,255,1), 0px 6px 18px rgba(30,41,59,0.10)',
      }
    case 'bento':
      if (kind === 'inset') return { backgroundColor: c.background, borderWidth: 0, borderColor: 'transparent' }
      return { backgroundColor: c.card, borderWidth: 0, borderColor: 'transparent' }
    default:
      if (kind === 'inset') return { backgroundColor: c.background, borderWidth: 0, borderColor: 'transparent' }
      return { backgroundColor: c.card, borderWidth: 1, borderColor: c.border }
  }
}

type Backdrop = { backgroundColor: string; backgroundImage?: string }

/**
 * What every screen is drawn on: the plain screen colour, or in Glass and Liquid glass a colour wash made from the
 * chosen colour (drawn once per screen by React Native; nothing moves, so it costs no battery).
 */
export function backdrop(): Backdrop {
  return backdropOf(look.style, isDark, current)
}

function backdropOf(style: StyleChoice, night: boolean, c: Colours): Backdrop {
  if (style === 'glass') {
    return night
      ? { backgroundColor: '#0f172a', backgroundImage: `linear-gradient(160deg, #0f172a 0%, ${c.navy} 55%, #3b0764 100%)` }
      : { backgroundColor: '#e8ecfb', backgroundImage: `linear-gradient(160deg, ${c.primarySoft} 0%, #efe3ff 50%, #ffe4f1 100%)` }
  }
  if (style === 'liquid') {
    return night
      ? {
          backgroundColor: '#0b1020',
          backgroundImage: `radial-gradient(circle at 15% 10%, ${c.primary} 0%, transparent 45%), radial-gradient(circle at 90% 40%, #a21caf 0%, transparent 40%), radial-gradient(circle at 25% 90%, #b45309 0%, transparent 40%)`,
        }
      : {
          backgroundColor: '#eef2fb',
          backgroundImage: `radial-gradient(circle at 15% 10%, #bae6fd 0%, transparent 45%), radial-gradient(circle at 90% 40%, #f5d0fe 0%, transparent 40%), radial-gradient(circle at 25% 90%, #fde68a 0%, transparent 40%)`,
        }
  }
  return { backgroundColor: c.background }
}

/** A small drawing of a style for the Style choice: its screen, a card on it, its corners and its main colour. */
export function stylePreview(style: StyleChoice, accent: AccentChoice, night: boolean) {
  const c: Colours = { ...(night ? dark : light), ...accents[accent][night ? 'dark' : 'light'], ...styleColours(style, night) }
  return { screen: backdropOf(style, night, c), card: surfaceOf('small', style, night, c), corner: radii[style].sm, primary: c.primary, text: c.text, muted: c.muted }
}
/** A text size made bigger by the chosen text size. */
export function textSize(size: number): number {
  return Math.round(size * textScale)
}

/** Text sizes before the chosen text size: use them in sheet() styles, or through textSize() anywhere else. */
export const font = { small: 13, body: 15, title: 18, big: 24 } as const

const remakes: (() => void)[] = []

/** What StyleSheet.create takes. */
type Styles = Parameters<typeof StyleSheet.create>[0]

/**
 * A value made once (outside a screen) from the colours or text size, such as the tab bar's options: `make` runs now,
 * and again when the look changes, into the same object.
 */
export function live<T extends object>(make: () => T): T {
  const made = make()
  remakes.push(() => {
    const next = make() as Record<string, unknown>
    const into = made as Record<string, unknown>
    for (const key of Object.keys(into)) if (!(key in next)) delete into[key]
    Object.assign(into, next)
  })
  return made
}

/**
 * StyleSheet.create with the chosen colours and text size: `make` is run again when the look changes, and every
 * fontSize and lineHeight grows with the chosen text size. Every style of the app is made with this.
 */
export function sheet<S extends Styles>(make: () => S & Styles): Readonly<S> {
  return live(() => {
    const styles = make()
    if (textScale === 1) return StyleSheet.create(styles)
    const scaled: Record<string, unknown> = {}
    for (const [name, style] of Object.entries(styles as Record<string, Record<string, unknown>>)) {
      const next = { ...style }
      if (typeof next.fontSize === 'number') next.fontSize = textSize(next.fontSize)
      if (typeof next.lineHeight === 'number') next.lineHeight = textSize(next.lineHeight)
      scaled[name] = next
    }
    return StyleSheet.create(scaled as S)
  })
}

let version = 0
const watchers = new Set<() => void>()

/** A number that grows with each new look: give it as `key` to what must be drawn again (LookNavigation does). */
export function useLookVersion(): number {
  return useSyncExternalStore(
    (changed) => {
      watchers.add(changed)
      return () => watchers.delete(changed)
    },
    () => version,
  )
}

/**
 * Saves a new look and shows it at once: the colours, every style and the open screens are made again (the screen
 * stays where it was; a bill being made is kept). Nothing is restarted, so it takes a moment, also offline.
 */
export async function setLook(next: Look): Promise<void> {
  await SecureStore.setItemAsync(lookKey, JSON.stringify(next))
  look = { ...next }
  takeChoice()
  for (const remake of remakes) remake()
  version++
  for (const changed of watchers) changed()
}
