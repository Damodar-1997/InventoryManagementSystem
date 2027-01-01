import { businessText, businessTypeStore, type BusinessType } from './business.ts'
import { hi } from './i18n/hi.ts'
import { te } from './i18n/te.ts'

/**
 * The languages of the screens (website and phone). Each user chooses their own; it is saved on the server
 * (PUT /api/v1/me/language) and comes back in /me/context as `user.language`.
 *
 * The English text is the key: `translate('te', 'Add user')` gives the Telugu words, or the English text when there
 * is no translation yet, so a screen never shows a blank or a code.
 */
export type Language = 'en' | 'te' | 'hi'

export const languages: readonly { code: Language; name: string; english: string }[] = [
  { code: 'en', name: 'English', english: 'English' },
  { code: 'te', name: 'తెలుగు', english: 'Telugu' },
  { code: 'hi', name: 'हिन्दी', english: 'Hindi' },
]

export const dictionaries: Record<Exclude<Language, 'en'>, Readonly<Record<string, string>>> = { te, hi }

export function isLanguage(value: unknown): value is Language {
  return value === 'en' || value === 'te' || value === 'hi'
}

export type TranslateVars = Record<string, string | number>

/**
 * The words for `text` in `language`, with `{name}` places filled from `vars`. Falls back to the English text. The
 * business type (ADR 0032) first swaps a few words, e.g. "Products" → "Menu" for a restaurant.
 */
export function translate(language: Language, text: string, vars?: TranslateVars): string {
  return translateFor(businessTypeStore.get(), language, text, vars)
}

/** translate() for a given business type (the screens' hooks pass the type they drew with). */
export function translateFor(businessType: BusinessType, language: Language, text: string, vars?: TranslateVars): string {
  const key = businessText(businessType, text)
  const words = language === 'en' ? key : (dictionaries[language][key] ?? dictionaries[language][text] ?? key)
  if (!vars) return words
  return words.replace(/\{(\w+)\}/g, (match, name: string) => (name in vars ? String(vars[name]) : match))
}

export type Translate = (text: string, vars?: TranslateVars) => string

/**
 * The language now shown, for the whole app. Web and phone read it with React's useSyncExternalStore and keep it in
 * step with the server's value; until someone signs in it is the language last chosen on this device.
 */
function createLanguageStore() {
  let current: Language = 'en'
  const listeners = new Set<() => void>()
  return {
    get: (): Language => current,
    set(language: Language) {
      if (language === current) return
      current = language
      for (const listener of listeners) listener()
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

export const languageStore = createLanguageStore()
