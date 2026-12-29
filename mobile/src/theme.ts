import { reloadAppAsync } from 'expo'
import * as SecureStore from 'expo-secure-store'
import { Appearance, StyleSheet } from 'react-native'

/**
 * Colours and sizes of the mobile app (docs/design/06-ui-navigation.md §6.4 and §6.6): light or dark, with one of four
 * colours taken from the web app's themes (Classic Blue, Emerald, Saffron, Royal Purple).
 *
 * The look (light or dark, the colour and the text size) is chosen once, when the app starts: this file reads the person's choice
 * from the phone before any screen is drawn, and every style is made with those values. Nothing is re-coloured while
 * the app runs, so dark mode and large text cost no battery. Changing the choice starts the app again (setLook).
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

/** The look this run of the app uses. */
export const look: Look = readLook()

// A chosen light or dark also goes to the phone's own parts (calendar, dialogs, keyboard).
if (look.theme !== 'system') {
  try {
    Appearance.setColorScheme(look.theme)
  } catch {
    // An old phone without it: only the app's own screens change.
  }
}

/** True when this run is dark. */
export const isDark = look.theme === 'dark' || (look.theme === 'system' && Appearance.getColorScheme() === 'dark')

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

export const colors: Readonly<typeof light> = { ...(isDark ? dark : light), ...accents[look.accent][isDark ? 'dark' : 'light'] }

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const

export const radius = { sm: 8, md: 12, lg: 16 } as const

/** How much bigger text is: Normal, Large, Larger. The phone's own font size still applies on top. */
export const textScale = look.text === 'larger' ? 1.3 : look.text === 'large' ? 1.15 : 1

/** A text size made bigger by the chosen text size. */
export function textSize(size: number): number {
  return Math.round(size * textScale)
}

/** Text sizes before the chosen text size: use them in sheet() styles, or through textSize() anywhere else. */
export const font = { small: 13, body: 15, title: 18, big: 24 } as const

/**
 * StyleSheet.create with the chosen text size: every fontSize and lineHeight in the styles grows with it. Every style
 * of the app is made with this, so one choice changes all the text.
 */
export const sheet: typeof StyleSheet.create = (styles) => {
  if (textScale === 1) return StyleSheet.create(styles)
  const scaled: Record<string, unknown> = {}
  for (const [name, style] of Object.entries(styles as Record<string, Record<string, unknown>>)) {
    const next = { ...style }
    if (typeof next.fontSize === 'number') next.fontSize = textSize(next.fontSize)
    if (typeof next.lineHeight === 'number') next.lineHeight = textSize(next.lineHeight)
    scaled[name] = next
  }
  return StyleSheet.create(scaled as typeof styles)
}

/** Saves a new look and starts the app again with it (a bill being made is lost, so the screen says so first). */
export async function setLook(next: Look): Promise<void> {
  await SecureStore.setItemAsync(lookKey, JSON.stringify(next))
  await reloadAppAsync('The look changed')
}
