import { type ComponentRef, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ActivityIndicator,
  Animated,
  type DimensionValue,
  Keyboard,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native'
import { formatDate } from '@ims/shared'
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker'
import { useCopied } from './copy'
import { useT } from './i18n'
import { Icon, type IconName } from './icons'
import { KeyboardReveal, useKeyboardReveal } from './keyboard'
import { backdrop, colors, fieldSurface, font, radius, sheet, space, surface } from './theme'

/** A full screen holding a list that scrolls by itself (FlatList). */
export function ListScreen({ children }: { children: ReactNode }) {
  return <View style={styles.screen}>{children}</View>
}

/**
 * A scrolling screen with pull-to-refresh. When the keyboard opens, the screen gets shorter by the part the keyboard
 * covers, and the box being typed in scrolls into view just above the keyboard. Android draws the app behind the
 * keyboard (edge to edge), so the app has to make this room itself.
 */
export function Screen({ children, refreshing, onRefresh }: { children: ReactNode; refreshing?: boolean; onRefresh?: () => void }) {
  const box = useRef<ComponentRef<typeof View>>(null)
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null)
  const offset = useRef(0)
  const keyboardTop = useRef<number | null>(null)
  const [covered, setCovered] = useState(0)

  const reveal = useCallback(() => {
    // After the new layout: the screen has just got shorter, or the focus has just moved.
    setTimeout(() => {
      const input = TextInput.State.currentlyFocusedInput()
      const top = keyboardTop.current
      if (!input || top === null) return
      input.measureInWindow((_x, y, _width, height) => {
        const hidden = y + height + space.lg - top
        if (hidden > 0) scroll.current?.scrollTo({ y: offset.current + hidden, animated: true })
      })
    }, 80)
  }, [])

  useEffect(() => {
    const shown = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', (event) => {
      const top = event.endCoordinates.screenY
      keyboardTop.current = top
      box.current?.measureInWindow((_x, y, _width, height) => {
        setCovered(Math.max(0, y + height - top))
        reveal()
      })
    })
    const hidden = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => {
      keyboardTop.current = null
      setCovered(0)
    })
    return () => {
      shown.remove()
      hidden.remove()
    }
  }, [reveal])

  return (
    <View ref={box} style={[styles.screen, { paddingBottom: covered }]}>
      <KeyboardReveal.Provider value={reveal}>
        <ScrollView
          ref={scroll}
          style={styles.flex}
          contentContainerStyle={styles.screenContent}
          keyboardShouldPersistTaps="handled"
          onScroll={(event) => (offset.current = event.nativeEvent.contentOffset.y)}
          scrollEventThrottle={16}
          refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} colors={[colors.primary]} tintColor={colors.primary} progressBackgroundColor={colors.card} /> : undefined}
        >
          {children}
        </ScrollView>
      </KeyboardReveal.Provider>
    </View>
  )
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>
}

export function Title({ children }: { children: ReactNode }) {
  return <Text style={styles.title}>{children}</Text>
}

export function Muted({ children }: { children: ReactNode }) {
  return <Text style={styles.muted}>{children}</Text>
}

type ButtonVariant = 'primary' | 'outline' | 'danger'

export function Button({
  label,
  onPress,
  variant = 'primary',
  disabled,
  busy,
  style,
}: {
  label: string
  onPress: () => void
  variant?: ButtonVariant
  disabled?: boolean
  busy?: boolean
  style?: StyleProp<ViewStyle>
}) {
  const off = disabled || busy
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy }}
      onPress={off ? undefined : onPress}
      style={({ pressed }) => [styles.button, buttonStyles[variant], off && styles.disabled, pressed && styles.pressed, style]}
    >
      {busy ? (
        <ActivityIndicator color={variant === 'outline' ? colors.primary : colors.white} />
      ) : (
        <Text style={[styles.buttonText, variant === 'outline' && styles.buttonTextOutline]}>{label}</Text>
      )}
    </Pressable>
  )
}

/**
 * A labelled text box. A secret box (password, PIN) gets a Show / Hide button, so people can check what they typed.
 */
export function Field({ label, error, hint, secureTextEntry, ...input }: TextInputProps & { label: string; error?: string | null; hint?: string }) {
  const t = useT()
  const [shown, setShown] = useState(false)
  const reveal = useKeyboardReveal()
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View>
        <TextInput
          placeholderTextColor={colors.muted}
          accessibilityLabel={label}
          style={[styles.input, secureTextEntry ? styles.inputSecret : null, error ? styles.inputError : null]}
          secureTextEntry={secureTextEntry && !shown}
          autoCapitalize={secureTextEntry ? 'none' : undefined}
          autoCorrect={secureTextEntry ? false : undefined}
          {...input}
          onFocus={(event) => {
            reveal()
            input.onFocus?.(event)
          }}
        />
        {secureTextEntry ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${shown ? t('Hide') : t('Show')} ${label}`}
            onPress={() => setShown((s) => !s)}
            hitSlop={8}
            style={styles.reveal}
          >
            <Text style={styles.revealText}>{shown ? t('Hide') : t('Show')}</Text>
          </Pressable>
        ) : null}
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  )
}

/** 'YYYY-MM-DD' to a local date (midnight), or null. */
function parseDay(value: string | null | undefined): Date | null {
  const m = value ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null
}

/** A local date to 'YYYY-MM-DD'. */
function dayText(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/**
 * A labelled date box: tapping it opens the phone's calendar. The value is 'YYYY-MM-DD', or '' for no date (then a
 * Clear link is not shown). Android shows the calendar as a dialog; iOS shows it under the box until Done.
 */
export function DateField({
  label,
  value,
  onChange,
  hint,
  error,
  placeholder,
  minimumDate,
  clearable = true,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  hint?: string
  error?: string | null
  placeholder?: string
  minimumDate?: Date
  clearable?: boolean
}) {
  const t = useT()
  const [iosOpen, setIosOpen] = useState(false)
  const date = parseDay(value)
  // The day the calendar opens on; "today" is taken when it opens, not while drawing.
  const [today, setToday] = useState<Date | null>(null)
  const start = date ?? minimumDate ?? today ?? new Date(2000, 0, 1)

  const open = () => {
    Keyboard.dismiss()
    const now = new Date()
    setToday(now)
    const from = date ?? minimumDate ?? now
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        value: from,
        mode: 'date',
        minimumDate,
        onChange: (event, picked) => {
          if (event.type === 'set' && picked) onChange(dayText(picked))
        },
      })
    } else setIosOpen((o) => !o)
  }

  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${date ? formatDate(value) : placeholder ?? t('Pick a date')}`}
        onPress={open}
        style={({ pressed }) => [styles.input, styles.dateBox, error ? styles.inputError : null, pressed ? styles.pressed : null]}
      >
        <Text style={date ? styles.dateText : styles.datePlaceholder}>{date ? formatDate(value) : placeholder ?? t('Pick a date')}</Text>
        <Text style={styles.dateIcon}>📅</Text>
      </Pressable>
      {iosOpen && Platform.OS === 'ios' ? (
        <View>
          <DateTimePicker
            value={start}
            mode="date"
            display="inline"
            minimumDate={minimumDate}
            onChange={(_event, picked) => {
              if (picked) onChange(dayText(picked))
            }}
          />
          <Pressable accessibilityRole="button" onPress={() => setIosOpen(false)} hitSlop={8} style={styles.dateLink}>
            <Text style={styles.revealText}>{t('Done')}</Text>
          </Pressable>
        </View>
      ) : null}
      {clearable && date ? (
        <Pressable accessibilityRole="button" onPress={() => onChange('')} hitSlop={8} style={styles.dateLink}>
          <Text style={styles.revealText}>{t('Clear date')}</Text>
        </Pressable>
      ) : null}
      {error ? <Text style={styles.error}>{error}</Text> : hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  )
}

export function ErrorBox({ message }: { message: string | null | undefined }) {
  if (!message) return null
  return (
    <View accessibilityRole="alert" style={styles.errorBox}>
      <Text style={styles.errorBoxText}>{message}</Text>
    </View>
  )
}

export function Notice({ message, tone = 'info' }: { message: string; tone?: 'info' | 'success' | 'warning' }) {
  const palette = tone === 'success' ? [colors.successSoft, colors.success] : tone === 'warning' ? [colors.warningSoft, colors.warning] : [colors.primarySoft, colors.primary]
  return (
    <View style={[styles.notice, { backgroundColor: palette[0] }]}>
      <Text style={[styles.noticeText, { color: palette[1] }]}>{message}</Text>
    </View>
  )
}

/**
 * Grey shapes that softly pulse while the data comes, in the shape of what will be there, so the screen does not jump.
 * The pulse runs on the phone's own animation thread and stops as soon as the data is there.
 */
export function Skeleton({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const [pulse] = useState(() => new Animated.Value(0.45))
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 700, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0.45, duration: 700, useNativeDriver: true }),
      ]),
    )
    loop.start()
    return () => loop.stop()
  }, [pulse])
  return (
    <Animated.View accessibilityLabel="Loading" accessibilityRole="progressbar" style={[style, { opacity: pulse }]}>
      {children}
    </Animated.View>
  )
}

/** One grey block of a skeleton. */
export function Bone({ width = '100%', height = 14, round, style }: { width?: DimensionValue; height?: number; round?: boolean; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.bone, { width, height }, round && { borderRadius: height / 2 }, style]} />
}

/**
 * While a screen loads: `list` (rows, the default), `home` (the Home screen's cards), `lines` (a few lines inside a
 * card) or `spinner` (the app starting, where the next screen is not known yet).
 */
export function Loading({ kind = 'list' }: { kind?: 'list' | 'home' | 'lines' | 'spinner' }) {
  if (kind === 'spinner')
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    )
  if (kind === 'lines')
    return (
      <Skeleton style={styles.skeletonLines}>
        <Bone width="70%" />
        <Bone width="90%" />
        <Bone width="50%" />
      </Skeleton>
    )
  if (kind === 'home')
    return (
      <Skeleton style={styles.skeletonScreen}>
        <Bone height={128} style={styles.boneCard} />
        <View style={styles.skeletonRow}>
          {[0, 1, 2, 3].map((i) => (
            <View key={i} style={styles.skeletonAction}>
              <Bone width={44} height={44} round />
              <Bone width={48} height={10} />
            </View>
          ))}
        </View>
        <Bone height={150} style={styles.boneCard} />
        <Bone height={170} style={styles.boneCard} />
      </Skeleton>
    )
  return (
    <Skeleton style={styles.skeletonScreen}>
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <View key={i} style={styles.skeletonItem}>
          <Bone width={44} height={44} style={styles.boneThumb} />
          <View style={styles.skeletonText}>
            <Bone width={i % 2 ? '55%' : '75%'} />
            <Bone width="40%" height={11} />
          </View>
          <Bone width={56} />
        </View>
      ))}
    </Skeleton>
  )
}

/** The Bill screen's product tiles while they load: two columns of grey tiles. */
export function TileSkeleton({ width }: { width: number }) {
  return (
    <Skeleton style={styles.tileGrid}>
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <View key={i} style={[styles.tile, { width }]}>
          <Bone height={width * 0.62} style={styles.boneThumb} />
          <Bone width="80%" />
          <Bone width="45%" height={12} />
        </View>
      ))}
    </Skeleton>
  )
}

/**
 * Nothing to show: a picture, what it means, and what to do next (with a button when there is one thing to do), in
 * place of a bare grey sentence.
 */
export function Empty({ message, hint, icon = 'empty', action }: { message: string; hint?: string; icon?: IconName; action?: { label: string; onPress: () => void } }) {
  return (
    <View style={styles.empty}>
      <View style={styles.emptyIcon}>
        <Icon name={icon} size={30} color={colors.primary} strokeWidth={1.8} />
      </View>
      <Text style={styles.emptyTitle}>{message}</Text>
      {hint ? <Text style={styles.emptyHint}>{hint}</Text> : null}
      {action ? <Button label={action.label} onPress={action.onPress} style={styles.emptyAction} /> : null}
    </View>
  )
}

export type BadgeTone = 'success' | 'warning' | 'danger' | 'neutral'

export function Badge({ label, tone = 'neutral' }: { label: string; tone?: BadgeTone }) {
  const palette =
    tone === 'success' ? [colors.successSoft, colors.success] : tone === 'warning' ? [colors.warningSoft, colors.warning] : tone === 'danger' ? [colors.dangerSoft, colors.danger] : [colors.solid, colors.muted]
  return <Text style={[styles.badge, { backgroundColor: palette[0], color: palette[1] }]}>{label}</Text>
}

/** A label on the left and a value on the right. */
export function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={styles.row}>
      <Text style={[styles.rowLabel, strong && styles.strong]}>{label}</Text>
      <Text style={[styles.rowValue, strong && styles.strong]}>{value}</Text>
    </View>
  )
}

/** A line with a code on the right: tap it to copy the code. */
export function CopyRow({ label, value }: { label: string; value: string }) {
  const t = useT()
  const { copied, copy } = useCopied()
  return (
    <Pressable
      onPress={() => void copy(value)}
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value}`}
      accessibilityHint={t('Tap to copy')}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <Text style={styles.rowLabel}>{label}</Text>
      <View style={styles.copyValue}>
        <Text style={[styles.rowValue, styles.strong]} selectable>
          {value}
        </Text>
        {copied ? <Text style={styles.copied}>{t('Copied')}</Text> : <Icon name="copy" size={16} color={colors.primary} />}
      </View>
    </Pressable>
  )
}

/** A tappable line in a list. */
export function ListItem({ title, subtitle, subtitleLines = 1, left, right, onPress }: {
  title: string
  subtitle?: string | null
  /** Lines the subtitle may use (a line break in it starts the next). */
  subtitleLines?: number
  /** Shown before the text, e.g. a product picture. */
  left?: ReactNode
  right?: ReactNode
  onPress?: () => void
}) {
  return (
    <Pressable accessibilityRole={onPress ? 'button' : undefined} onPress={onPress} style={({ pressed }) => [styles.listItem, pressed && onPress && styles.pressed]}>
      {left}
      <View style={styles.listText}>
        <Text style={styles.listTitle} numberOfLines={2}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={styles.muted} numberOfLines={subtitleLines}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {typeof right === 'string' ? <Text style={styles.listRight}>{right}</Text> : right}
    </Pressable>
  )
}

/** Choose one of a few options, side by side. */
export function Segmented<T extends string>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (value: T) => void }) {
  return (
    <View style={styles.segmented}>
      {options.map((option) => (
        <Pressable
          key={option.value}
          accessibilityRole="button"
          accessibilityState={{ selected: option.value === value }}
          onPress={() => onChange(option.value)}
          style={[styles.segment, option.value === value && styles.segmentOn]}
        >
          <Text style={[styles.segmentText, option.value === value && styles.segmentTextOn]}>{option.label}</Text>
        </Pressable>
      ))}
    </View>
  )
}

/** Choose one of many options (categories, units, GST rates): chips that wrap onto more lines. */
export function Chips<T extends string>({ label, options, value, onChange }: { label?: string; options: { value: T; label: string }[]; value: T; onChange: (value: T) => void }) {
  return (
    <View style={styles.field}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <View style={styles.chips}>
        {options.map((option) => {
          const on = option.value === value
          return (
            <Pressable
              key={option.value}
              accessibilityRole="button"
              accessibilityLabel={label ? `${label}: ${option.label}` : option.label}
              accessibilityState={{ selected: on }}
              onPress={() => onChange(option.value)}
              style={({ pressed }) => [styles.chip, on && styles.chipOn, pressed && styles.pressed]}
            >
              <Text style={[styles.chipText, on && styles.chipTextOn]}>{option.label}</Text>
            </Pressable>
          )
        })}
      </View>
    </View>
  )
}

/** A choice chip: raised a little for Soft, a line for the others. */
function chipSurface() {
  const small = surface('small')
  return small.boxShadow ? small : {}
}

const buttonStyles = sheet(() => ({
  primary: { backgroundColor: colors.primary },
  outline: { ...surface('small'), borderWidth: 1, borderColor: colors.primary },
  danger: { backgroundColor: colors.danger },
}))

const styles = sheet(() => ({
  screen: { flex: 1, backgroundColor: colors.screen },
  flex: { flex: 1 },
  screenContent: { padding: space.lg, gap: space.md, paddingBottom: space.xl * 2 },
  card: { ...surface('card'), borderRadius: radius.md, padding: space.lg, gap: space.sm },
  title: { fontSize: font.title, fontWeight: '700', color: colors.text },
  muted: { fontSize: font.small, color: colors.muted },
  strong: { fontWeight: '700', color: colors.text },
  button: { minHeight: 48, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.lg },
  buttonText: { color: colors.white, fontSize: font.body, fontWeight: '600' },
  buttonTextOutline: { color: colors.primary },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.75 },
  field: { gap: space.xs },
  label: { fontSize: font.small, fontWeight: '600', color: colors.text },
  input: { minHeight: 48, ...fieldSurface(), borderRadius: radius.sm, paddingHorizontal: space.md, fontSize: font.body, color: colors.text },
  inputError: { borderColor: colors.danger, borderWidth: 1 },
  inputSecret: { paddingRight: 64 },
  reveal: { position: 'absolute', right: 0, top: 0, bottom: 0, width: 60, alignItems: 'center', justifyContent: 'center' },
  revealText: { color: colors.primary, fontWeight: '700', fontSize: font.small },
  dateBox: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  dateText: { fontSize: font.body, color: colors.text },
  datePlaceholder: { fontSize: font.body, color: colors.muted },
  dateIcon: { fontSize: font.body },
  dateLink: { alignSelf: 'flex-start', paddingVertical: space.xs },
  error: { fontSize: font.small, color: colors.danger },
  hint: { fontSize: font.small, color: colors.muted },
  errorBox: { backgroundColor: colors.dangerSoft, borderRadius: radius.sm, padding: space.md },
  errorBoxText: { color: colors.danger, fontSize: font.body },
  notice: { borderRadius: radius.sm, padding: space.md },
  noticeText: { fontSize: font.body },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl, ...backdrop() },
  empty: { paddingVertical: space.xl * 1.5, paddingHorizontal: space.xl, alignItems: 'center', gap: space.sm },
  emptyIcon: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft, marginBottom: space.xs },
  emptyTitle: { fontSize: font.body, fontWeight: '700', color: colors.text, textAlign: 'center' },
  emptyHint: { fontSize: font.small, color: colors.muted, textAlign: 'center' },
  emptyAction: { alignSelf: 'stretch', marginTop: space.sm },
  bone: { borderRadius: 6, backgroundColor: colors.skeleton },
  boneCard: { borderRadius: radius.lg },
  boneThumb: { borderRadius: radius.sm },
  skeletonScreen: { flex: 1, padding: space.lg, gap: space.md, ...backdrop() },
  skeletonLines: { gap: space.sm, paddingVertical: space.xs },
  skeletonRow: { flexDirection: 'row', justifyContent: 'space-between' },
  skeletonAction: { alignItems: 'center', gap: space.xs, flex: 1 },
  skeletonItem: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm },
  skeletonText: { flex: 1, gap: space.sm },
  tileGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  tile: { gap: space.sm, padding: space.sm, borderRadius: radius.md, ...surface('small') },
  badge: { fontSize: 12, fontWeight: '600', paddingHorizontal: space.sm, paddingVertical: 2, borderRadius: 999, overflow: 'hidden' },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md, paddingVertical: 2 },
  rowLabel: { fontSize: font.body, color: colors.muted, flexShrink: 1 },
  rowValue: { fontSize: font.body, color: colors.text, textAlign: 'right' },
  copyValue: { flexDirection: 'row', alignItems: 'center', gap: space.xs, flexShrink: 1 },
  copied: { fontSize: font.small, color: colors.primary, fontWeight: '700' },
  listItem: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  listText: { flex: 1, gap: 2 },
  listTitle: { fontSize: font.body, fontWeight: '600', color: colors.text },
  listRight: { fontSize: font.body, fontWeight: '600', color: colors.text },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chip: { minHeight: 40, paddingHorizontal: space.md, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, ...chipSurface(), alignItems: 'center', justifyContent: 'center' },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary, boxShadow: 'none' },
  chipText: { fontSize: font.body, color: colors.text },
  chipTextOn: { color: colors.white, fontWeight: '600' },
  segmented: { flexDirection: 'row', ...surface('inset'), borderRadius: radius.sm, padding: 3, gap: 3 },
  segment: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm - 2 },
  segmentOn: { ...surface('small'), borderWidth: 0 },
  segmentText: { fontSize: font.small, fontWeight: '600', color: colors.muted },
  segmentTextOn: { color: colors.primary },
}))
