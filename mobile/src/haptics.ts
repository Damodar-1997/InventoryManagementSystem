import * as Haptics from 'expo-haptics'

/**
 * A short vibration that confirms a tap (expo-haptics, MIT). Very light on the battery: a few milliseconds of the
 * phone's vibration motor, only when the person taps. Phones without it (or with vibration turned off) feel nothing.
 */
export const haptic = {
  /** A product added, a quantity changed. */
  tap: () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined),
  /** A choice made (payment method, quick amount). */
  select: () => void Haptics.selectionAsync().catch(() => undefined),
  /** A bill saved. */
  success: () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined),
  /** Something refused (out of stock, a problem to fix). */
  warn: () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined),
}
