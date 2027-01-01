import { languages, type Language } from '@ims/shared'
import { Children, type ReactNode } from 'react'
import { ActivityIndicator, Modal, Pressable, Switch, Text, View } from 'react-native'
import { useT } from './i18n'
import { Icon, type IconName } from './icons'
import { colors, font, isDark, look, radius, setLook, sheet, space, surface, useLookVersion } from './theme'
import { Badge } from './ui'

/**
 * The pieces of the More tab: a small header, quick tiles, and short rows with an icon in groups. Plain views only
 * (no animation library), and the heavy parts (the look, the e-mail, switching) open on their own page or sheet, so
 * More draws quickly and stays light on battery.
 */
type Tone = 'success' | 'warning' | 'danger' | 'neutral'

/** The person: picture (tap it to change, when onAvatarPress is given), name, one line under it, and a status badge. */
export function MoreHeader({ avatar, name, detail, badge, onAvatarPress }: {
  avatar: ReactNode
  name: string
  detail?: string | null
  badge?: { label: string; tone: Tone } | null
  onAvatarPress?: () => void
}) {
  const t = useT()
  return (
    <View style={styles.header}>
      {onAvatarPress ? (
        <Pressable accessibilityRole="button" accessibilityLabel={t('Change picture')} onPress={onAvatarPress} hitSlop={6} style={({ pressed }) => pressed && styles.pressed}>
          {avatar}
          <View style={styles.cameraDot}>
            <Icon name="camera" size={13} color={colors.white} strokeWidth={2.5} />
          </View>
        </Pressable>
      ) : (
        avatar
      )}
      <View style={styles.flex}>
        <Text style={styles.name} numberOfLines={1}>
          {name}
        </Text>
        {detail ? (
          <Text style={styles.sub} numberOfLines={2}>
            {detail}
          </Text>
        ) : null}
      </View>
      {badge ? <Badge label={badge.label} tone={badge.tone} /> : null}
    </View>
  )
}

export type QuickTile = { key: string; icon: IconName; label: string; detail?: string | null; attention?: boolean; onPress: () => void }

/** Up to three big buttons for what is used most. */
export function QuickTiles({ tiles }: { tiles: (QuickTile | false | null | undefined)[] }) {
  const shown = tiles.filter((tile): tile is QuickTile => !!tile)
  if (shown.length === 0) return null
  return (
    <View style={styles.tiles}>
      {shown.map((tile) => (
        <Pressable
          key={tile.key}
          accessibilityRole="button"
          accessibilityLabel={tile.detail ? `${tile.label}, ${tile.detail}` : tile.label}
          onPress={tile.onPress}
          style={({ pressed }) => [styles.tile, pressed && styles.tilePressed]}
        >
          <View style={[styles.tileIcon, tile.attention && styles.tileIconWarn]}>
            <Icon name={tile.icon} size={20} color={tile.attention ? colors.warning : colors.primary} />
          </View>
          <Text style={styles.tileLabel} numberOfLines={1}>
            {tile.label}
          </Text>
          {tile.detail ? (
            <Text style={[styles.tileDetail, tile.attention && styles.warnText]} numberOfLines={1}>
              {tile.detail}
            </Text>
          ) : null}
        </Pressable>
      ))}
    </View>
  )
}

/** A group of rows under a small heading. Rows that are not shown (false or null) are left out; an empty group is not drawn. */
export function MoreSection({ title, children }: { title?: string; children: ReactNode }) {
  const rows = Children.toArray(children)
  if (rows.length === 0) return null
  return (
    <View>
      {title ? <Text style={styles.sectionTitle}>{title}</Text> : null}
      <View style={styles.group}>
        {rows.map((row, index) => (
          <View key={index}>
            {index > 0 ? <View style={styles.divider} /> : null}
            {row}
          </View>
        ))}
      </View>
    </View>
  )
}

/** One row: icon, title, a short line under it, and on the right a badge, a control or an arrow. */
export function MoreRow({ icon, title, subtitle, badge, right, danger, busy, onPress, onLongPress }: {
  icon: IconName
  title: string
  subtitle?: string | null
  badge?: { label: string; tone: Tone } | null
  /** A control instead of the arrow (a switch). */
  right?: ReactNode
  danger?: boolean
  busy?: boolean
  onPress?: () => void
  onLongPress?: () => void
}) {
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}
      disabled={busy || !onPress}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [styles.row, pressed && onPress && styles.rowPressed]}
    >
      <View style={[styles.rowIcon, danger && styles.rowIconDanger]}>
        <Icon name={icon} size={18} color={danger ? colors.danger : colors.primary} />
      </View>
      <View style={styles.flex}>
        <Text style={[styles.rowTitle, danger && styles.dangerText]} numberOfLines={2}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={styles.sub} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {badge ? <Badge label={badge.label} tone={badge.tone} /> : null}
      {busy ? <ActivityIndicator color={colors.primary} /> : right !== undefined ? right : onPress && !danger ? <Icon name="chevron" size={18} color={colors.muted} /> : null}
    </Pressable>
  )
}

/** The language, changed with one tap, each in its own script so people find theirs. */
export function LanguageRow({ value, onChange }: { value: Language; onChange: (value: Language) => void }) {
  const t = useT()
  return (
    <View style={styles.row}>
      <View style={styles.rowIcon}>
        <Icon name="language" size={18} color={colors.primary} />
      </View>
      <View style={styles.wrap}>
        <Text style={[styles.rowTitle, styles.languageTitle]}>{t('Language')}</Text>
        <View style={styles.segments} accessibilityRole="radiogroup">
          {languages.map((language) => {
            const on = language.code === value
            return (
              <Pressable
                key={language.code}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                accessibilityLabel={`${t('Language')}: ${language.name}`}
                onPress={() => !on && onChange(language.code)}
                hitSlop={4}
                style={[styles.segment, on && styles.segmentOn]}
              >
                <Text style={[styles.segmentText, on && styles.segmentTextOn]}>{language.name}</Text>
              </Pressable>
            )
          })}
        </View>
      </View>
    </View>
  )
}

/** Dark colours on or off at once. "Same as phone" stays on the Colour and text size page. */
export function DarkModeRow() {
  const t = useT()
  useLookVersion()
  return (
    <MoreRow
      icon="moon"
      title={t('Dark mode')}
      subtitle={look.theme === 'system' ? t('Same as phone') : null}
      right={
        <Switch
          accessibilityLabel={t('Dark mode')}
          value={isDark}
          onValueChange={(on) => void setLook({ ...look, theme: on ? 'dark' : 'light' }).catch(() => undefined)}
          trackColor={{ false: colors.border, true: colors.primary }}
          thumbColor={colors.white}
        />
      }
    />
  )
}

export type Choice = { key: string; label: string; icon: IconName; danger?: boolean; onPress: () => void }

/** A short list of choices that slides up from the bottom (change the picture, switch to another part of the app). */
export function ChoiceSheet({ visible, title, message, choices, onClose }: { visible: boolean; title: string; message?: string | null; choices: Choice[]; onClose: () => void }) {
  const t = useT()
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel={t('Close')} />
      <View style={styles.sheet}>
        <View style={styles.handle} />
        <Text style={styles.sheetTitle}>{title}</Text>
        {message ? <Text style={styles.sub}>{message}</Text> : null}
        <View style={styles.group}>
          {choices.map((choice, index) => (
            <View key={choice.key}>
              {index > 0 ? <View style={styles.divider} /> : null}
              <MoreRow
                icon={choice.icon}
                title={choice.label}
                danger={choice.danger}
                right={null}
                onPress={() => {
                  onClose()
                  choice.onPress()
                }}
              />
            </View>
          ))}
        </View>
        <Pressable accessibilityRole="button" onPress={onClose} style={({ pressed }) => [styles.cancel, pressed && styles.pressed]}>
          <Text style={styles.cancelText}>{t('Cancel')}</Text>
        </Pressable>
      </View>
    </Modal>
  )
}

const styles = sheet(() => ({
  flex: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.7 },
  header: { flexDirection: 'row', alignItems: 'center', gap: space.md, ...surface('card'), borderRadius: radius.lg, padding: space.md },
  cameraDot: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.primary,
    borderWidth: 2,
    borderColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { fontSize: font.title, fontWeight: '700', color: colors.text },
  sub: { fontSize: font.small, color: colors.muted },
  // Bento: the quick tiles wrap two to a row and stand taller, like the Home tiles.
  tiles: look.style === 'bento' ? { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm } : { flexDirection: 'row', gap: space.sm },
  tile:
    look.style === 'bento'
      ? { flexBasis: '47%', flexGrow: 1, alignItems: 'flex-start', gap: 2, ...surface('card'), borderRadius: radius.lg, padding: space.md, minHeight: 96 }
      : { flex: 1, alignItems: 'center', gap: 2, ...surface('card'), borderRadius: radius.lg, paddingVertical: space.md, paddingHorizontal: space.xs },
  tilePressed: { backgroundColor: colors.primarySoft },
  tileIcon: { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center', marginBottom: 2 },
  tileIconWarn: { backgroundColor: colors.warningSoft },
  tileLabel: { fontSize: font.small, fontWeight: '700', color: colors.text },
  tileDetail: { fontSize: 11, color: colors.muted },
  warnText: { color: colors.warning, fontWeight: '700' },
  sectionTitle: { fontSize: font.small, fontWeight: '700', color: colors.muted, marginLeft: space.xs, marginBottom: space.xs },
  // No overflow: hidden, so the Soft and Liquid glass shadows can show around the group.
  group: { ...surface('card'), borderRadius: radius.lg },
  divider: { height: 1, backgroundColor: colors.border, marginLeft: 56 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md, paddingHorizontal: space.md, minHeight: 56 },
  rowPressed: { opacity: 0.6 },
  rowIcon: { width: 32, height: 32, borderRadius: radius.sm, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  rowIconDanger: { backgroundColor: colors.dangerSoft },
  rowTitle: { fontSize: font.body, fontWeight: '600', color: colors.text },
  dangerText: { color: colors.danger },
  wrap: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  languageTitle: { flexShrink: 0 },
  segments: { flexDirection: 'row', ...surface('inset'), borderRadius: radius.sm, padding: 2, gap: 2 },
  segment: { paddingVertical: 6, paddingHorizontal: space.sm, borderRadius: radius.sm - 2 },
  segmentOn: { ...surface('small'), borderWidth: 1, borderColor: colors.primary },
  segmentText: { fontSize: font.small, color: colors.muted, fontWeight: '600' },
  segmentTextOn: { color: colors.primary },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { backgroundColor: colors.solid, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: space.lg, gap: space.md, paddingBottom: space.xl + space.md },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border },
  sheetTitle: { fontSize: font.title, fontWeight: '700', color: colors.text },
  cancel: { alignItems: 'center', paddingVertical: space.md, borderRadius: radius.md, ...surface('small') },
  cancelText: { fontSize: font.body, fontWeight: '700', color: colors.primary },
}))
