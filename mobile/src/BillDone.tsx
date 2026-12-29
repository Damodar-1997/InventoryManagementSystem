import { formatMoney } from '@ims/shared'
import { useEffect, useState } from 'react'
import { Animated, StyleSheet, Text, View } from 'react-native'
import { haptic } from './haptics'
import { useT } from './i18n'
import { colors, font, radius, space } from './theme'

/**
 * The top of the screen right after a bill is saved: a green tick that pops in, the amount, the bill number and the
 * change to give back, large. Uses React Native's own Animated (no extra library); the phone vibrates once.
 */
export function BillDone({ title, total, number, note, change }: { title: string; total: number; number: string; note?: string | null; change?: number | null }) {
  const t = useT()
  const pop = useState(() => new Animated.Value(0))[0]

  useEffect(() => {
    haptic.success()
    Animated.spring(pop, { toValue: 1, friction: 5, tension: 120, useNativeDriver: true }).start()
  }, [pop])

  return (
    <View style={styles.box} accessibilityRole="summary" accessibilityLabel={`${title}. ${formatMoney(total)}. ${number}`}>
      <Animated.View style={[styles.tick, { transform: [{ scale: pop }], opacity: pop }]}>
        <Text style={styles.tickMark}>✓</Text>
      </Animated.View>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.amount}>{formatMoney(total)}</Text>
      <Text style={styles.number}>{[number, note].filter(Boolean).join(' · ')}</Text>
      {change ? (
        <View style={styles.change}>
          <Text style={styles.changeLabel}>{t('Give back')}</Text>
          <Text style={styles.changeAmount}>{formatMoney(change)}</Text>
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', gap: space.xs, paddingVertical: space.lg, borderRadius: radius.lg, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border },
  tick: { width: 76, height: 76, borderRadius: 38, backgroundColor: colors.successSoft, alignItems: 'center', justifyContent: 'center', marginBottom: space.sm },
  tickMark: { fontSize: 42, fontWeight: '700', color: colors.success, lineHeight: 50 },
  title: { fontSize: font.title, fontWeight: '700', color: colors.text },
  amount: { fontSize: 32, fontWeight: '700', color: colors.text },
  number: { fontSize: font.small, color: colors.muted },
  change: { marginTop: space.md, alignItems: 'center', paddingVertical: space.sm, paddingHorizontal: space.xl, borderRadius: radius.md, backgroundColor: colors.warningSoft },
  changeLabel: { fontSize: font.small, fontWeight: '600', color: colors.warning },
  changeAmount: { fontSize: font.big, fontWeight: '700', color: colors.warning },
})
