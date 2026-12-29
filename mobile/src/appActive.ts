import { AppState } from 'react-native'

/**
 * Whether the app is on the screen now. Timers that repeat (sync, licence clock, live refresh) skip their turn while the
 * app is in the background or the screen is off, so the phone can sleep: no network or work then, which saves battery
 * and keeps the phone cool. They catch up as soon as the app is opened again.
 */
export function appIsActive(): boolean {
  return AppState.currentState === 'active'
}

/** Calls `onActive` each time the app comes back to the screen. Returns a function that stops it. */
export function onAppActive(onActive: () => void): () => void {
  const subscription = AppState.addEventListener('change', (state) => {
    if (state === 'active') onActive()
  })
  return () => subscription.remove()
}
