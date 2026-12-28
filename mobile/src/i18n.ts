import { isLanguage, type Language, languageStore, translate, type Translate } from '@ims/shared'
import * as SecureStore from 'expo-secure-store'
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { api } from './session'

/**
 * The language of the screens on the phone. Each user chooses their own (saved on the server, the same as on the
 * website); before sign-in the phone uses the language last chosen on it. Words with no translation show in English.
 */
const storageKey = 'ims.language'

void SecureStore.getItemAsync(storageKey)
  .then((value) => {
    if (isLanguage(value)) languageStore.set(value)
  })
  .catch(() => undefined)

function apply(language: Language) {
  languageStore.set(language)
  void SecureStore.setItemAsync(storageKey, language).catch(() => undefined)
}

export function useLanguage(): Language {
  return useSyncExternalStore(languageStore.subscribe, languageStore.get)
}

/** `t('New bill')` → the words in the user's language. `t('{n} bills', { n: 3 })` fills in the places. */
export function useT(): Translate {
  const language = useLanguage()
  return useCallback<Translate>((text, vars) => translate(language, text, vars), [language])
}

/** Follows the language saved on the server for the signed-in user (from /me/context). */
export function useServerLanguage(language: string | undefined) {
  useEffect(() => {
    if (isLanguage(language)) apply(language)
  }, [language])
}

/** Change the language: at once on screen, then saved for the user when signed in, so the website uses it too. */
export async function chooseLanguage(language: Language, signedIn: boolean): Promise<void> {
  apply(language)
  if (signedIn) {
    try {
      await api.send('PUT', '/api/v1/me/language', { language })
    } catch {
      // Without internet the phone keeps the choice; it is saved for the user the next time they pick a language.
    }
  }
}
