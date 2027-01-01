import '@testing-library/jest-dom/vitest'
import { businessTypeStore, languageStore } from '@ims/shared'
import { cleanup, configure } from '@testing-library/react'
import { afterEach } from 'vitest'

// Test files run in parallel on every core, so a busy machine can take more than the default second to show a page.
configure({ asyncUtilTimeout: 5000 })

afterEach(() => {
  cleanup()
  // Every test starts in English: a language chosen in one test must not carry into the next.
  localStorage.removeItem('ims.language')
  languageStore.set('en')
  // …and as a general shop (ADR 0032).
  businessTypeStore.set('general')
})
