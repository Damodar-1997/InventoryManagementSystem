import { useState } from 'react'
import { Text, View } from 'react-native'
import { useT } from './i18n'
import { accents, colors, font, isDark, look, radius, setLook, sheet, space, type AccentChoice, type TextChoice, type ThemeChoice } from './theme'
import { Button, Card, Chips, ErrorBox, Muted, Title } from './ui'

/**
 * Dark mode, the colour and large text, for this phone only (More). The app draws every screen once with the chosen look, so it
 * starts again to show a new one (theme.ts explains why: no extra battery).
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

  const apply = async () => {
    setBusy(true)
    setError(null)
    try {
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
      <Chips
        label={t('Colour')}
        options={[
          { value: 'blue', label: t('Blue') },
          { value: 'green', label: t('Green') },
          { value: 'orange', label: t('Orange') },
          { value: 'purple', label: t('Purple') },
        ]}
        value={accent}
        onChange={setAccent}
      />
      {/* The chosen colour on a button, before it is applied (light or dark as the app is now). */}
      <View style={[styles.swatch, { backgroundColor: accents[accent][isDark ? 'dark' : 'light'].primary }]}>
        <Text style={styles.swatchText}>{t('Take payment')}</Text>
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
      {changed ? (
        <>
          <Muted>{t('The app starts again to show the new look. A bill not saved yet is lost.')}</Muted>
          <Button label={t('Apply')} busy={busy} onPress={() => void apply()} />
        </>
      ) : null}
    </Card>
  )
}

const styles = sheet({
  sample: { color: colors.text, fontWeight: '600' },
  swatch: { borderRadius: radius.md, paddingVertical: space.md, alignItems: 'center' },
  swatchText: { color: colors.white, fontSize: font.body, fontWeight: '700' },
})
