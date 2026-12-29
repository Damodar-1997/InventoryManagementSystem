import type { BottomTabBarButtonProps } from '@react-navigation/bottom-tabs'
import { Pressable, Text, View } from 'react-native'
import { haptic } from './haptics'
import { Icon } from './icons'
import { colors, sheet, space } from './theme'

/**
 * The Bill tab: a round navy ₹ button raised above the middle of the tab bar, the thing tapped most. It still opens the
 * Bill tab like any tab (same onPress), so the back button and the tab state work as before. The other tab options are
 * in tabOptions.tsx.
 */
export function BillTabButton({ onPress, onLongPress, accessibilityState, style, label }: BottomTabBarButtonProps & { label: string }) {
  const on = !!accessibilityState?.selected
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={accessibilityState}
      accessibilityLabel={label}
      onPress={(event) => {
        haptic.tap()
        onPress?.(event)
      }}
      onLongPress={onLongPress}
      style={[style, styles.billTab]}
    >
      {({ pressed }) => (
        <>
          <View style={[styles.billCircle, on && styles.billCircleOn, pressed && styles.pressed]}>
            <Icon name="bill" color={colors.white} size={28} strokeWidth={2.4} />
          </View>
          <Text style={[styles.billLabel, on && styles.billLabelOn]}>{label}</Text>
        </>
      )}
    </Pressable>
  )
}

const styles = sheet(() => ({
  pressed: { opacity: 0.8 },
  billTab: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', paddingBottom: space.xs },
  billCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    marginTop: -22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.navy,
    borderWidth: 4,
    borderColor: colors.card,
    elevation: 6,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
  },
  billCircleOn: { backgroundColor: colors.primary },
  billLabel: { fontSize: 12, fontWeight: '600', color: colors.muted },
  billLabelOn: { color: colors.primary },
}))
