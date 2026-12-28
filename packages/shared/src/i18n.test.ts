import { describe, expect, it } from 'vitest'
import { dictionaries, isLanguage, languageStore, translate } from './i18n.ts'

const places = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('languages', () => {
  it('falls back to the English text and fills in the places', () => {
    expect(translate('en', 'Sign in')).toBe('Sign in')
    expect(translate('te', 'Sign in')).toBe('సైన్ ఇన్')
    expect(translate('hi', 'Sign in')).toBe('साइन इन')
    expect(translate('te', 'Not translated yet')).toBe('Not translated yet')
    expect(translate('hi', 'Page {n}', { n: 3 })).toBe('पेज 3')
    expect(translate('en', 'Hello, {name}', { name: 'Asha' })).toBe('Hello, Asha')
    expect(translate('en', 'Keeps {unknown} places')).toBe('Keeps {unknown} places')
  })

  it('has the same words in Telugu and Hindi, with the same places as the English', () => {
    const { te, hi } = dictionaries
    expect(Object.keys(te).sort()).toEqual(Object.keys(hi).sort())
    for (const dictionary of [te, hi]) {
      for (const [english, words] of Object.entries(dictionary)) {
        expect(words.trim(), english).not.toBe('')
        expect(places(words), english).toEqual(places(english))
      }
    }
  })

  it('knows only English, Telugu and Hindi, and tells listeners about a change', () => {
    expect(isLanguage('te')).toBe(true)
    expect(isLanguage('fr')).toBe(false)
    let calls = 0
    const stop = languageStore.subscribe(() => calls++)
    languageStore.set('hi')
    languageStore.set('hi')
    expect(languageStore.get()).toBe('hi')
    languageStore.set('en')
    stop()
    expect(calls).toBe(2)
  })
})
