import qrcode from 'qrcode-generator'
import { useMemo } from 'react'
import { View } from 'react-native'
import { SvgXml } from 'react-native-svg'

/**
 * A QR code drawn as SVG, with qrcode-generator (MIT, about 50 KB). It replaced bwip-js here, which carries every kind
 * of barcode (about 2 MB) and made the app bigger for one QR code. Text is sent as UTF-8, so names in Telugu or Hindi
 * (a UPI payee name) read back correctly.
 */
const utf8 = new TextEncoder()
qrcode.stringToBytes = (text: string) => Array.from(utf8.encode(text))

/** Quiet border around the code, in modules (squares). */
const MARGIN = 2

function qrSvg(value: string): string {
  const code = qrcode(0, 'M')
  code.addData(value, 'Byte')
  code.make()
  const count = code.getModuleCount()
  const side = count + MARGIN * 2
  // One path with a 1×1 square per dark module: light to draw, however big the code is.
  let path = ''
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (code.isDark(row, col)) path += `M${col + MARGIN} ${row + MARGIN}h1v1h-1z`
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${side} ${side}" shape-rendering="crispEdges"><rect width="${side}" height="${side}" fill="#FFFFFF"/><path d="${path}" fill="#000000"/></svg>`
}

export function QrCode({ value, size = 220, label = 'UPI QR code' }: { value: string; size?: number; label?: string }) {
  const xml = useMemo(() => qrSvg(value), [value])
  return (
    <View accessibilityRole="image" accessibilityLabel={label} style={{ width: size, height: size, alignSelf: 'center' }}>
      <SvgXml xml={xml} width={size} height={size} />
    </View>
  )
}
