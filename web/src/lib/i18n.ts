import { businessTypeOf, businessTypeStore, isLanguage, type Language, languageStore, translateFor, type Translate } from '@ims/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { api } from './api'
import { meContextKey } from './queryClient'

/**
 * The language of the screens. Each user chooses their own (saved on the server); before sign-in the website uses
 * the language last chosen on this computer. Words with no translation yet show in English.
 */
const storageKey = 'ims.language'

function saved(): Language {
  try {
    const value = localStorage.getItem(storageKey)
    return isLanguage(value) ? value : 'en'
  } catch {
    return 'en'
  }
}

function apply(language: Language) {
  languageStore.set(language)
  try {
    localStorage.setItem(storageKey, language)
  } catch {
    // Private mode: the choice still holds until the page is closed.
  }
}

languageStore.set(saved())
languageStore.subscribe(() => {
  document.documentElement.lang = languageStore.get()
})
document.documentElement.lang = languageStore.get()

export function useLanguage(): Language {
  return useSyncExternalStore(languageStore.subscribe, languageStore.get)
}

/** `t('Add user')` → the words in the user's language. `t('{n} users', { n: 3 })` fills in the places. */
export function useT(): Translate {
  const language = useLanguage()
  // The business type swaps some words (ADR 0032); a change must redraw the screens too.
  const businessType = useSyncExternalStore(businessTypeStore.subscribe, businessTypeStore.get)
  return useCallback<Translate>((text, vars) => translateFor(businessType, language, text, vars), [businessType, language])
}

/** Follows the signed-in business's type (from /me/context); a general shop when signed out. */
export function useBusinessWords(businessType: string | undefined) {
  useEffect(() => {
    businessTypeStore.set(businessTypeOf(businessType))
    return () => businessTypeStore.set('general')
  }, [businessType])
}

/** Follows the language saved on the server for the signed-in user (from /me/context). */
export function useServerLanguage(language: string | undefined) {
  useEffect(() => {
    if (isLanguage(language)) apply(language)
  }, [language])
}

/** Change the language: at once on screen, then saved for the user (when signed in) so the phone uses it too. */
export function useSetLanguage(signedIn: boolean) {
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: (language: Language) => api.send('PUT', '/api/v1/me/language', { language }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: meContextKey }),
  })
  return (language: Language) => {
    apply(language)
    if (signedIn) save.mutate(language)
  }
}
