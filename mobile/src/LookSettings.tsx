import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useT } from './i18n'
import { Icon } from './icons'
import { accentChoices, accents, colors, font, isDark, look, radius, setLook, sheet, space, type AccentChoice, type TextChoice, type ThemeChoice } from './theme'
import { Button, Card, Chips, ErrorBox, Muted, Title } from './ui'

const accentNames: Record<AccentChoice, string> = { blue: 'Blue', green: 'Green', orange: 'Orange', purple: 'Purple' }

/**
 * Dark mode, the colour and large text, for this phone only (More). Apply shows the new look at once, on the same
 * screen, with no restart (theme.ts setLook).
 */
export function LookSettings() {
  const t = useT()
  const [theme, setTheme] = useState<ThemeChoice>(look.theme)
  const [text, setText] = useState<TextChoice>(look.text)
  const [accent, setAccent] = useState<AccentChoice>(look.accent)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const changed = theme !== look.theme || text !== look.text || accent !== look.accent
  const sample = text === 'larger' ? 1.3 : text === 'large' ? 1.15 : 1
  // The tiles show the shades of the chosen Light or Dark ("Same as phone": as the app is now).
  const shade = theme === 'dark' || (theme === 'system' && isDark) ? 'dark' : 'light'

  const apply = async () => {
    setBusy(true)
    setError(null)
    try {
      // This screen is drawn again with the new look (its choices then match it).
      await setLook({ theme, text, accent })
    } catch {
      setBusy(false)
      setError(t('Could not change the look. Close the app and open it again.'))
    }
  }

  return (
    <Card>
      <Title>{t('Look')}</Title>
      <Chips
        label={t('Colours')}
        options={[
          { value: 'system', label: t('Same as phone') },
          { value: 'light', label: t('Light') },
          { value: 'dark', label: t('Dark') },
        ]}
        value={theme}
        onChange={setTheme}
      />
      <View style={styles.field}>
        <Text style={styles.label}>{t('Colour')}</Text>
        {/* Each colour as a tile in its own colours: the main colour and its soft shade, a tick on the chosen one. */}
        <View style={styles.tiles} accessibilityRole="radiogroup">
          {accentChoices.map((choice) => {
            const on = choice === accent
            const shades = accents[choice][shade]
            return (
              <Pressable
                key={choice}
                accessibilityRole="radio"
                accessibilityLabel={`${t('Colour')}: ${t(accentNames[choice])}`}
                accessibilityState={{ checked: on }}
                onPress={() => setAccent(choice)}
                style={({ pressed }) => [styles.tile, { backgroundColor: shades.primarySoft, borderColor: on ? shades.primary : colors.border }, on && styles.tileOn, pressed && styles.pressed]}
              >
                <View style={[styles.circle, { backgroundColor: shades.primary }]}>{on ? <Icon name="check" size={20} color={colors.white} strokeWidth={3} /> : null}</View>
                <View style={[styles.bar, { backgroundColor: shades.navy }]} />
                <Text style={[styles.tileText, { color: on ? shades.primary : colors.text }]} numberOfLines={1}>
                  {t(accentNames[choice])}
                </Text>
              </Pressable>
            )
          })}
        </View>
        <Muted>{t('Buttons and links will be in this colour.')}</Muted>
      </View>
      <Chips
        label={t('Text size')}
        options={[
          { value: 'normal', label: t('Normal') },
          { value: 'large', label: t('Large') },
          { value: 'larger', label: t('Larger') },
        ]}
        value={text}
        onChange={setText}
      />
      {/* How big ordinary text will be with the chosen size. */}
      <Text style={[styles.sample, { fontSize: Math.round(font.body * sample) }]}>{t('Rice 1 kg ₹ 60.00')}</Text>
      <Muted>{t('Dark colours are easy on the eyes at night and save battery on many phones.')}</Muted>
      <ErrorBox message={error} />
      {changed ? <Button label={t('Apply')} busy={busy} onPress={() => void apply()} /> : null}
    </Card>
  )
}

const styles = sheet(() => ({
  field: { gap: space.xs },
  label: { fontSize: font.small, fontWeight: '600', color: colors.text },
  tiles: { flexDirection: 'row', gap: space.sm },
  tile: { flex: 1, alignItems: 'center', gap: space.xs, paddingVertical: space.sm, borderRadius: radius.md, borderWidth: 1 },
  tileOn: { borderWidth: 2 },
  pressed: { opacity: 0.75 },
  circle: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  bar: { width: 28, height: 4, borderRadius: 2 },
  tileText: { fontSize: font.small, fontWeight: '700' },
  sample: { color: colors.text, fontWeight: '600' },
}))
