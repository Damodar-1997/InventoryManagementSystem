import { Children, type ReactNode } from 'react'
import { Text, View } from 'react-native'
import { colors, font, radius, sheet, space, surface } from './theme'

/**
 * The Bento style's tile grid (Home, Reports): a few key figures as rounded tiles of two sizes, the first one wide and
 * in the main colour. Plain views: no library, nothing moves.
 */
export function BentoGrid({ children }: { children: ReactNode }) {
  const tiles = Children.toArray(children)
  if (tiles.length === 0) return null
  return <View style={styles.grid}>{tiles}</View>
}

export function BentoTile({ label, value, detail, wide, main }: { label: string; value: string; detail?: string; wide?: boolean; main?: boolean }) {
  return (
    <View style={[styles.tile, wide && styles.wide, main && styles.main]} accessible accessibilityLabel={[label, value, detail].filter(Boolean).join('. ')}>
      <Text style={[styles.label, main && styles.onMain]} numberOfLines={1}>
        {label}
      </Text>
      <Text style={[styles.value, wide && styles.valueWide, main && styles.onMain]} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      {detail ? (
        <Text style={[styles.detail, main && styles.onMain]} numberOfLines={1}>
          {detail}
        </Text>
      ) : null}
    </View>
  )
}

const styles = sheet(() => ({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  tile: { flexBasis: '47%', flexGrow: 1, minHeight: 88, justifyContent: 'space-between', gap: 2, padding: space.md, borderRadius: radius.md, ...surface('card') },
  wide: { flexBasis: '100%', minHeight: 104 },
  main: { backgroundColor: colors.primary, borderColor: colors.primary },
  label: { fontSize: font.small, fontWeight: '600', color: colors.muted },
  value: { fontSize: font.title, fontWeight: '800', color: colors.text },
  valueWide: { fontSize: 30 },
  detail: { fontSize: 12, color: colors.muted },
  onMain: { color: colors.white },
}))
