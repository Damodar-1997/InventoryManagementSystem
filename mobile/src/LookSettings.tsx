import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useT } from './i18n'
import { accentNames, styleNames } from './lookNames'
import { Icon } from './icons'
import {
  accentChoices,
  accents,
  colors,
  font,
  isDark,
  look,
  radius,
  setLook,
  sheet,
  space,
  styleChoices,
  stylePreview,
  type AccentChoice,
  type StyleChoice,
  type TextChoice,
  type ThemeChoice,
} from './theme'
import { Button, Card, Chips, ErrorBox, Muted, Screen, Title } from './ui'

/** Style and colours (More), on its own page so More stays short. */
export function LookScreen() {
  return (
    <Screen>
      <LookSettings />
    </Screen>
  )
}

/**
 * The style, dark mode, the colour and large text, for this phone only (More). Apply shows the new look at once, on
 * the same screen, with no restart (theme.ts setLook).
 */
export function LookSettings() {
  const t = useT()
  const [theme, setTheme] = useState<ThemeChoice>(look.theme)
  const [text, setText] = useState<TextChoice>(look.text)
  const [accent, setAccent] = useState<AccentChoice>(look.accent)
  const [style, setStyle] = useState<StyleChoice>(look.style)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const changed = theme !== look.theme || text !== look.text || accent !== look.accent || style !== look.style
  const sample = text === 'larger' ? 1.3 : text === 'large' ? 1.15 : 1
  // The tiles show the shades of the chosen Light or Dark ("Same as phone": as the app is now).
  const shade = theme === 'dark' || (theme === 'system' && isDark) ? 'dark' : 'light'

  const apply = async () => {
    setBusy(true)
    setError(null)
    try {
      // This screen is drawn again with the new look (its choices then match it).
      await setLook({ theme, text, accent, style })
    } catch {
      setBusy(false)
      setError(t('Could not change the look. Close the app and open it again.'))
    }
  }

  return (
    <Card>
      <Title>{t('Look')}</Title>
      <View style={styles.field}>
        <Text style={styles.label}>{t('Style')}</Text>
        {/* Each style drawn small, in the chosen colour and Light or Dark: a screen with a card and a button on it. */}
        <View style={styles.styleTiles} accessibilityRole="radiogroup">
          {styleChoices.map((choice) => {
            const on = choice === style
            const sample = stylePreview(choice, accent, shade === 'dark')
            return (
              <Pressable
                key={choice}
                accessibilityRole="radio"
                accessibilityLabel={`${t('Style')}: ${t(styleNames[choice].name)}`}
                accessibilityState={{ checked: on }}
                onPress={() => setStyle(choice)}
                style={({ pressed }) => [styles.styleTile, on && styles.styleTileOn, pressed && styles.pressed]}
              >
                <View style={[styles.stylePicture, sample.screen]}>
                  <View style={[styles.styleCard, sample.card, { borderRadius: sample.corner }]}>
                    <View style={[styles.styleLine, { backgroundColor: sample.text }]} />
                    <View style={[styles.styleLineShort, { backgroundColor: sample.muted }]} />
                    <View style={[styles.styleButton, { backgroundColor: sample.primary, borderRadius: sample.corner / 2 }]} />
                  </View>
                  {on ? (
                    <View style={styles.styleTick}>
                      <Icon name="check" size={14} color={colors.white} strokeWidth={3} />
                    </View>
                  ) : null}
                </View>
                <Text style={[styles.tileText, on && styles.styleNameOn]} numberOfLines={1}>
                  {t(styleNames[choice].name)}
                </Text>
                <Text style={styles.styleHint} numberOfLines={2}>
                  {t(styleNames[choice].hint)}
                </Text>
              </Pressable>
            )
          })}
        </View>
      </View>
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
  styleTiles: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  styleTile: { flexBasis: '30%', flexGrow: 1, gap: 2, padding: space.xs, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border },
  styleTileOn: { borderWidth: 2, borderColor: colors.primary },
  stylePicture: { height: 64, borderRadius: radius.sm, padding: space.sm, justifyContent: 'center', overflow: 'hidden' },
  styleCard: { padding: 6, gap: 4 },
  styleLine: { height: 4, width: '70%', borderRadius: 2 },
  styleLineShort: { height: 3, width: '45%', borderRadius: 2, opacity: 0.6 },
  styleButton: { height: 8, width: 24, alignSelf: 'flex-end' },
  styleTick: { position: 'absolute', top: 4, right: 4, width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
  styleNameOn: { color: colors.primary },
  styleHint: { fontSize: 11, color: colors.muted },
}))
