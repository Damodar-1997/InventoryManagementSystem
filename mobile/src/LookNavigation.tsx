import { NavigationContainer, type NavigationState } from '@react-navigation/native'
import { useState, type ReactNode } from 'react'
import { navTheme } from './navTheme'
import { useLookVersion } from './theme'

/**
 * The NavigationContainer of every part of the app. When the look changes (theme.ts setLook) it is drawn again with
 * the new styles, and opens the same screens it had open, so the person stays where they were.
 */
export function LookNavigation({ children }: { children: ReactNode }) {
  const version = useLookVersion()
  const [kept, setKept] = useState<NavigationState | undefined>(undefined)
  return (
    <NavigationContainer key={version} theme={navTheme} initialState={kept} onStateChange={setKept}>
      {children}
    </NavigationContainer>
  )
}
