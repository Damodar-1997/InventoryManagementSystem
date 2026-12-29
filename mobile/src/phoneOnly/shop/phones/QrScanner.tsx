import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native'
import { CameraView, useCameraPermissions } from 'expo-camera'
import { useRef, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useT } from '../../../i18n'
import type { RootStackParamList } from '../../../navigation'
import { colors, font, sheet, space } from '../../../theme'
import { Button, ErrorBox, Loading, Muted, Screen } from '../../../ui'
import { liveConfig, saveLiveConfig } from './live'
import { saveSyncRole, syncRole } from './role'
import { addressFromQr } from './staffPhone'

/**
 * Reads the QR code on the owner's phone (design 11 §3): to join the shop, or to find the owner's phone again when its
 * Wi-Fi address changed. Works outside any navigator (the start screen) and as a screen (ScanQrScreen).
 */
export function QrScanner({ help, onScan, onCancel }: { help: string; onScan: (text: string) => Promise<void>; onCancel: () => void }) {
  const t = useT()
  const [permission, requestPermission] = useCameraPermissions()
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)

  if (!permission) return <Loading kind="spinner" />
  if (!permission.granted) {
    return (
      <Screen>
        <Text style={styles.title}>{t('Camera needed')}</Text>
        <Muted>{t('The app uses the camera only to read the code. Nothing is recorded or saved.')}</Muted>
        <Button label={t('Allow the camera')} onPress={() => void requestPermission()} />
        <Button label={t('Cancel')} variant="outline" onPress={onCancel} />
      </Screen>
    )
  }

  return (
    <View style={styles.full}>
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={({ data }) => {
          if (busy.current || !data) return
          busy.current = true
          setError(null)
          onScan(data).catch((e: unknown) => {
            setError(e instanceof Error ? t(e.message) : String(e))
            // Let the person point at the right code again.
            setTimeout(() => (busy.current = false), 1500)
          })
        }}
      />
      <View style={styles.frame} pointerEvents="none" />
      <View style={styles.bottom}>
        <Text style={styles.help}>{help}</Text>
        <ErrorBox message={error} />
        <Button label={t('Cancel')} variant="outline" onPress={onCancel} />
      </View>
    </View>
  )
}

/** Scans the owner's Phones page QR code for its new Wi-Fi address (sync and live phones). */
export function ScanQrScreen() {
  const t = useT()
  const navigation = useNavigation()
  const route = useRoute<RouteProp<RootStackParamList, 'ShopScanQr'>>()
  return (
    <QrScanner
      help={t('Point the camera at the QR code on the owner’s Phones page')}
      onCancel={() => navigation.goBack()}
      onScan={async (text) => {
        const address = addressFromQr(text)
        if (route.params.purpose === 'syncAddress') {
          const role = await syncRole()
          if (role) await saveSyncRole({ ...role, mainAddress: address })
        } else {
          const config = await liveConfig()
          if (config) await saveLiveConfig({ ...config, address })
        }
        navigation.goBack()
      }}
    />
  )
}

const styles = sheet(() => ({
  full: { flex: 1, backgroundColor: '#000' },
  title: { fontSize: font.title, fontWeight: '700', color: colors.text },
  frame: { position: 'absolute', top: '25%', left: '15%', right: '15%', aspectRatio: 1, borderWidth: 3, borderColor: colors.white, borderRadius: 12 },
  bottom: { position: 'absolute', left: space.lg, right: space.lg, bottom: space.xl * 2, gap: space.md },
  help: { color: colors.white, fontSize: font.body, textAlign: 'center' },
}))
