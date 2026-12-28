import { StyleSheet, Text } from 'react-native'
import { useT } from '../../i18n'
import { colors, font } from '../../theme'
import { Button, Muted, Title } from '../../ui'
import { shareText } from '../platform'
import type { HostKeys } from './store'

/** The two values the shops' app must carry (design 10 §3.2), as the text to put in mobile/app.json. */
function appJsonSnippet(keys: HostKeys): string {
  return JSON.stringify({ extra: { licence: { publicKey: keys.publicKey, gistId: keys.gistId } } }, null, 2)
}

export function AppValues({ keys }: { keys: HostKeys }) {
  const t = useT()
  const snippet = appJsonSnippet(keys)
  return (
    <>
      <Title>{t('Values for the shops’ app')}</Title>
      <Muted>{t('Put these in mobile/app.json, under "expo", before building the app for shops. They are not secret.')}</Muted>
      <Text style={styles.code} selectable>
        {snippet}
      </Text>
      <Button label={t('Share')} variant="outline" onPress={() => void shareText(snippet)} />
    </>
  )
}

const styles = StyleSheet.create({
  code: { fontFamily: 'monospace', fontSize: font.small, color: colors.text, backgroundColor: colors.background, padding: 8 },
})
