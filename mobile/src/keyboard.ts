import { createContext, useContext } from 'react'

/** Scrolls the box being typed in above the keyboard (given by Screen in ui.tsx). Outside a Screen it does nothing. */
export const KeyboardReveal = createContext<() => void>(() => undefined)

/** For a text box that is not a Field: call it when the box gets focus, so it moves above the keyboard. */
export function useKeyboardReveal(): () => void {
  return useContext(KeyboardReveal)
}
