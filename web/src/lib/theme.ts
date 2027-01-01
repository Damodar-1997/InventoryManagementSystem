import { useSyncExternalStore } from 'react'

/**
 * Colour themes. The choice is kept in this browser (localStorage) — it is a display preference, not business data,
 * so it never goes to the server. It is applied before the first screen draws, the sign-in page included.
 */
/** The first three are shown straight away; the rest ("more") sit under More options. */
export const themes = [
  { id: 'classic', name: 'Classic Blue', description: 'Bright and clear, with deep blue.', dark: false, more: false, preview: ['#faf8ff', '#ffffff', '#0037b0', '#ededf9'] },
  { id: 'emerald', name: 'Emerald', description: 'Light and calm, with green.', dark: false, more: false, preview: ['#f5faf7', '#ffffff', '#00695c', '#dcefe6'] },
  { id: 'midnight', name: 'Midnight', description: 'Dark, easy on the eyes at night.', dark: true, more: false, preview: ['#11131b', '#1a1b23', '#b7c4ff', '#282932'] },
  { id: 'saffron', name: 'Saffron', description: 'Warm and bright, with deep orange.', dark: false, more: true, preview: ['#fffaf5', '#ffffff', '#c2410c', '#fde9d7'] },
  { id: 'purple', name: 'Royal Purple', description: 'Light and elegant, with violet.', dark: false, more: true, preview: ['#fbf8ff', '#ffffff', '#6d28d9', '#ede4fb'] },
  { id: 'graphite', name: 'Graphite', description: 'Dark grey with teal, low glare.', dark: true, more: true, preview: ['#121414', '#1c1e1e', '#5eead4', '#2a2e2e'] },
] as const

export type ThemeId = (typeof themes)[number]['id']

const storageKey = 'ims.theme'
const listeners = new Set<() => void>()

function isTheme(value: unknown): value is ThemeId {
  return themes.some((theme) => theme.id === value)
}

function readStored(): ThemeId {
  try {
    const stored = localStorage.getItem(storageKey)
    return isTheme(stored) ? stored : 'classic'
  } catch {
    return 'classic' // storage blocked (private mode): fall back quietly
  }
}

let current: ThemeId = readStored()

/** Puts the theme on <html>: dark themes get the .dark class; every theme but Classic and Midnight a data-theme. */
function apply(id: ThemeId) {
  const theme = themes.find((t) => t.id === id) ?? themes[0]
  const root = document.documentElement
  root.classList.toggle('dark', theme.dark)
  if (theme.id === 'classic' || theme.id === 'midnight') delete root.dataset.theme
  else root.dataset.theme = theme.id
  root.style.colorScheme = theme.dark ? 'dark' : 'light'
}

/** Called once at start-up, before React draws anything. */
export function applyStoredTheme() {
  current = readStored()
  apply(current)
}

export function getTheme(): ThemeId {
  return current
}

export function setTheme(theme: ThemeId) {
  current = theme
  apply(theme)
  try {
    localStorage.setItem(storageKey, theme)
  } catch {
    // not remembered, but still applied for this visit
  }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useTheme(): ThemeId {
  return useSyncExternalStore(subscribe, getTheme)
}

/**
 * Styles: how cards and boxes look, with any colour theme (the phone app has the same five). Flat is the default; the
 * others put data-style on <html> and index.css does the rest. Kept in this browser, like the theme. No blur: dialogs
 * open inside the page, and a blurred box would trap them.
 */
export const uiStyles = [
  { id: 'flat', name: 'Flat', description: 'Plain and clear, with thin lines.' },
  { id: 'soft', name: 'Soft', description: 'Raised cards with soft shadows.' },
  { id: 'glass', name: 'Glass', description: 'See-through cards over a colour wash.' },
  { id: 'liquid', name: 'Liquid glass', description: 'Clear glass with bright edges.' },
  { id: 'bento', name: 'Bento', description: 'Rounded tiles; the dashboard becomes a tile grid.' },
] as const

export type UiStyleId = (typeof uiStyles)[number]['id']

const styleKey = 'ims.style'

function isUiStyle(value: unknown): value is UiStyleId {
  return uiStyles.some((style) => style.id === value)
}

function readStoredStyle(): UiStyleId {
  try {
    const stored = localStorage.getItem(styleKey)
    return isUiStyle(stored) ? stored : 'flat'
  } catch {
    return 'flat'
  }
}

let currentStyle: UiStyleId = readStoredStyle()

function applyStyle(id: UiStyleId) {
  const root = document.documentElement
  if (id === 'flat') delete root.dataset.style
  else root.dataset.style = id
}

/** Called once at start-up with applyStoredTheme, before React draws anything. */
export function applyStoredStyle() {
  currentStyle = readStoredStyle()
  applyStyle(currentStyle)
}

export function getUiStyle(): UiStyleId {
  return currentStyle
}

export function setUiStyle(style: UiStyleId) {
  currentStyle = style
  applyStyle(style)
  try {
    localStorage.setItem(styleKey, style)
  } catch {
    // not remembered, but still applied for this visit
  }
  for (const listener of listeners) listener()
}

export function useUiStyle(): UiStyleId {
  return useSyncExternalStore(subscribe, getUiStyle)
}
