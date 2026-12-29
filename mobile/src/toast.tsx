import { useEffect, useState, useSyncExternalStore } from 'react'
import { Animated, Pressable, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useT } from './i18n'
import { Icon } from './icons'
import { radius, sheet, space } from './theme'
import { currentToast, hideToast as hide, subscribeToasts } from './toastStore'

/** The short messages of showToast (toastStore.ts), drawn once above everything (App.tsx), above the tab bar. */
export function ToastHost() {
  const t = useT()
  const insets = useSafeAreaInsets()
  const toast = useSyncExternalStore(subscribeToasts, currentToast)
  const [shown] = useState(() => new Animated.Value(0))

  useEffect(() => {
    if (!toast) return
    shown.setValue(0)
    Animated.timing(shown, { toValue: 1, duration: 180, useNativeDriver: true }).start()
    const timer = setTimeout(() => {
      Animated.timing(shown, { toValue: 0, duration: 180, useNativeDriver: true }).start(() => hide(toast.id))
    }, toast.undo ? 5000 : 2800)
    return () => clearTimeout(timer)
  }, [toast, shown])

  if (!toast) return null
  return (
    <View pointerEvents="box-none" style={[styles.place, { bottom: insets.bottom + 132 }]}>
      <Animated.View
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        style={[styles.toast, { opacity: shown, transform: [{ translateY: shown.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) }] }]}
      >
        <Icon name={toast.tone === 'success' ? 'good' : 'info'} size={20} color={toast.tone === 'success' ? '#6fd49a' : '#9db8ff'} />
        <Text style={styles.text} numberOfLines={2}>
          {toast.message}
        </Text>
        {toast.undo ? (
          <Pressable
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => {
              toast.undo?.()
              hide(toast.id)
            }}
            style={({ pressed }) => [styles.undo, pressed && styles.pressed]}
          >
            <Text style={styles.undoText}>{t('Undo')}</Text>
          </Pressable>
        ) : null}
      </Animated.View>
    </View>
  )
}

const styles = sheet(() => ({
  place: { position: 'absolute', left: space.lg, right: space.lg, alignItems: 'center' },
  // Always dark, in light and dark mode, so it stands out from the screen.
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    maxWidth: 520,
    width: '100%',
    minHeight: 48,
    paddingLeft: space.md,
    paddingRight: space.xs,
    paddingVertical: space.xs,
    borderRadius: radius.md,
    backgroundColor: '#22252f',
    elevation: 8,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
  text: { flex: 1, color: '#f2f3f7', fontSize: 15, paddingVertical: space.sm },
  undo: { minHeight: 40, paddingHorizontal: space.md, justifyContent: 'center', borderRadius: radius.sm },
  undoText: { color: '#9db8ff', fontSize: 15, fontWeight: '700' },
  pressed: { opacity: 0.7 },
}))
