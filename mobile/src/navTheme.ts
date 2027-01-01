import { DarkTheme, DefaultTheme, type Theme } from '@react-navigation/native'
import { colors, isDark, live } from './theme'

/** The headers, tab bar and screen backgrounds of every navigator, in the chosen light or dark colours. */
export const navTheme: Theme = live(() => ({
  ...(isDark ? DarkTheme : DefaultTheme),
  colors: {
    ...(isDark ? DarkTheme : DefaultTheme).colors,
    primary: colors.primary,
    background: colors.screen,
    // Headers and the tab bar stay solid in every style (see-through ones would show the screen under them).
    card: colors.bar,
    text: colors.text,
    border: colors.border,
    notification: colors.danger,
  },
}))
