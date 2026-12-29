import { StatusBar } from 'expo-status-bar'
import { Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { AppLogo } from './AppLogo'
import { useT } from './i18n'
import { font, radius, sheet, space } from './theme'

/**
 * The navy-teal band at the top of every page before sign-in (docs/design/06 §6.8), after the owner's SIMS sign-in
 * design: the logo, SIMS, the full name and the short line. Plain views only (no picture, no gradient library), so it
 * adds nothing to the app's size. Its colours are the brand's and stay the same in every colour theme and in dark mode.
 * It goes first inside a Screen, and reaches its edges and the top of the phone.
 */
export function BrandHeader() {
  const t = useT()
  const insets = useSafeAreaInsets()
  return (
    <View style={[styles.band, { paddingTop: insets.top + space.xl }]}>
      <StatusBar style="light" />
      <View style={[styles.wave, styles.waveTop]} />
      <View style={[styles.wave, styles.waveBottom]} />
      <View style={styles.row}>
        <AppLogo size={64} />
        <View style={styles.names}>
          <Text style={styles.sims}>SIMS</Text>
          <Text style={styles.full}>{t('Smart Inventory Management System')}</Text>
        </View>
      </View>
      <Text style={styles.heading}>{t('Manage inventory smarter and faster')}</Text>
      <View style={styles.bar} />
      <Text style={styles.line}>{t('Stock, billing, orders and reports, on the web and the phone.')}</Text>
    </View>
  )
}

const brand = { navy: '#0b1f4d', teal: '#14b8a6', text: '#ffffff', soft: '#c9d6ee' }

const styles = sheet(() => ({
  band: {
    marginTop: -space.lg,
    marginHorizontal: -space.lg,
    paddingHorizontal: space.xl,
    paddingBottom: space.xl,
    backgroundColor: brand.navy,
    borderBottomLeftRadius: radius.lg * 2,
    borderBottomRightRadius: radius.lg * 2,
    overflow: 'hidden',
    gap: space.sm,
  },
  // Two soft teal circles for the curve of the design.
  wave: { position: 'absolute', borderRadius: 999, backgroundColor: brand.teal },
  waveTop: { width: 260, height: 260, top: -150, right: -90, opacity: 0.35 },
  waveBottom: { width: 180, height: 180, bottom: -120, left: -60, opacity: 0.25 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginBottom: space.sm },
  names: { flex: 1, gap: 2 },
  sims: { color: brand.text, fontSize: 30, fontWeight: '800', letterSpacing: 1 },
  full: { color: brand.text, fontSize: font.small, fontWeight: '600' },
  heading: { color: brand.text, fontSize: font.big, fontWeight: '800', lineHeight: 30 },
  bar: { width: 56, height: 4, borderRadius: 2, backgroundColor: brand.teal },
  line: { color: brand.soft, fontSize: font.body },
}))
