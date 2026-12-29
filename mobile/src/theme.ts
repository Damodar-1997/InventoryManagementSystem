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
export interface Look {
  theme: ThemeChoice
  text: TextChoice
  accent: AccentChoice
}

const lookKey = 'ims.look'

function readLook(): Look {
  try {
    const saved = JSON.parse(SecureStore.getItem(lookKey) ?? '{}') as Partial<Look>
    return {
      theme: saved.theme === 'light' || saved.theme === 'dark' ? saved.theme : 'system',
      text: saved.text === 'large' || saved.text === 'larger' ? saved.text : 'normal',
      accent: accentChoices.includes(saved.accent as AccentChoice) ? (saved.accent as AccentChoice) : 'blue',
    }
  } catch {
    return { theme: 'system', text: 'normal', accent: 'blue' }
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
  textScale = look.text === 'larger' ? 1.3 : look.text === 'large' ? 1.15 : 1
}
takeChoice()

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const

export const radius = { sm: 8, md: 12, lg: 16 } as const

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
