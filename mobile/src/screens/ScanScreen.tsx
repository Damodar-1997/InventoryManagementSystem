import { useNavigation } from '@react-navigation/native'
import { CameraView, useCameraPermissions, type BarcodeType } from 'expo-camera'
import { useRef } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { handOverScan } from '../scan'
import { colors, font, sheet, space } from '../theme'
import { Button, Loading, Muted, Screen } from '../ui'

/** The barcode scanner: the first code read goes to the screen that opened it (scan.ts), then the scanner closes. */
const barcodeTypes: BarcodeType[] = ['ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39', 'qr']

export function ScanScreen() {
  const navigation = useNavigation()
  const [permission, requestPermission] = useCameraPermissions()
  const done = useRef(false)

  if (!permission) return <Loading kind="spinner" />

  if (!permission.granted) {
    return (
      <Screen>
        <Text style={styles.title}>Camera needed</Text>
        <Muted>The app uses the camera only to read barcodes. Nothing is recorded or saved.</Muted>
        <Button label="Allow the camera" onPress={() => void requestPermission()} />
        <Button label="Cancel" variant="outline" onPress={() => navigation.goBack()} />
      </Screen>
    )
  }

  return (
    <View style={styles.full}>
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes }}
        onBarcodeScanned={({ data }) => {
          if (done.current || !data) return
          done.current = true
          handOverScan(data)
          navigation.goBack()
        }}
      />
      <View style={styles.frame} pointerEvents="none" />
      <View style={styles.bottom}>
        <Text style={styles.help}>Point the camera at the barcode</Text>
        <Button label="Cancel" variant="outline" onPress={() => navigation.goBack()} />
      </View>
    </View>
  )
}

const styles = sheet(() => ({
  full: { flex: 1, backgroundColor: '#000' },
  title: { fontSize: font.title, fontWeight: '700', color: colors.text },
  frame: { position: 'absolute', top: '30%', left: '12%', right: '12%', height: '22%', borderWidth: 3, borderColor: colors.white, borderRadius: 12 },
  bottom: { position: 'absolute', left: space.lg, right: space.lg, bottom: space.xl * 2, gap: space.md },
  help: { color: colors.white, fontSize: font.body, textAlign: 'center' },
}))
