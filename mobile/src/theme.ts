/** Colours and sizes of the mobile app: the web app's Classic Blue theme (docs/design/06-ui-navigation.md). */
export const colors = {
  primary: '#0037b0',
  primarySoft: '#e8eefc',
  text: '#1a1b23',
  muted: '#5f6270',
  border: '#d5d7e2',
  background: '#f5f6fa',
  card: '#ffffff',
  success: '#1e7a46',
  successSoft: '#e6f4ec',
  warning: '#b45309',
  warningSoft: '#fff4e5',
  danger: '#b42318',
  dangerSoft: '#fde8e8',
  white: '#ffffff',
} as const

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const

export const radius = { sm: 8, md: 12, lg: 16 } as const

export const font = { small: 13, body: 15, title: 18, big: 24 } as const
