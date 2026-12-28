import { Linking, StyleSheet, Text, View } from 'react-native'
import { useT } from '../../i18n'
import { colors, font, radius, space } from '../../theme'
import { Button } from '../../ui'
import { useLicence } from './licenceContext'
import { stopMessage, warningMessage } from './licenceText'

/**
 * At the top of the shop's screens: red when stopped (what still works, and how to start again), amber for warnings.
 * Nothing when all is well.
 */
export function LicenceBanner() {
  const t = useT()
  const licence = useLicence()
  const { stopped, warnings } = licence.state
  const update = licence.memory.app
  const downloadUrl = update?.downloadUrl
  if (!stopped && warnings.length === 0) return null

  const canCheck = stopped === 'check_in_needed' || stopped === 'clock_back' || stopped === 'switched_off' || stopped === 'not_found' || stopped === 'ended'
  return (
    <View style={[styles.box, stopped ? styles.stopped : styles.warning]} accessibilityRole="alert">
      {stopped ? (
        <>
          <Text style={[styles.text, styles.stoppedText, styles.strong]}>{stopMessage(stopped, t, licence.entry?.checkInDays, licence.entry?.activeUntil)}</Text>
          <Text style={[styles.text, styles.stoppedText]}>{t('You can still see your data and save a backup. Nothing is deleted.')}</Text>
        </>
      ) : null}
      {warnings.map((w) => (
        <Text key={w.kind} style={[styles.text, stopped ? styles.stoppedText : styles.warningText]}>
          {warningMessage(w, t)}
        </Text>
      ))}
      {licence.lastError && canCheck ? <Text style={[styles.text, styles.stoppedText]}>{t(licence.lastError)}</Text> : null}
      {canCheck ? <Button label={t('Check now')} busy={licence.checking} onPress={() => void licence.checkNow()} /> : null}
      {(stopped === 'update_required' || warnings.some((w) => w.kind === 'update_ready')) && downloadUrl ? (
        <Button label={t('Download the new version')} variant="outline" onPress={() => void Linking.openURL(downloadUrl)} />
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  box: { borderRadius: radius.md, padding: space.md, gap: space.sm, marginBottom: space.md },
  stopped: { backgroundColor: colors.dangerSoft },
  warning: { backgroundColor: colors.warningSoft },
  text: { fontSize: font.body },
  strong: { fontWeight: '700' },
  stoppedText: { color: colors.danger },
  warningText: { color: colors.warning },
})
