// The plain build: SVG needs no zlib (the React Native build asks for react-zlib-js only for PNG output).
import { toSVG } from 'bwip-js/browser'
import { useMemo } from 'react'
import { View } from 'react-native'
import { SvgXml } from 'react-native-svg'

/** A QR code drawn as SVG (bwip-js, MIT; the same library the web app uses for labels and the UPI code). */
export function QrCode({ value, size = 220 }: { value: string; size?: number }) {
  const xml = useMemo(() => toSVG({ bcid: 'qrcode', text: value, scale: 4, paddingwidth: 2, paddingheight: 2, backgroundcolor: 'FFFFFF' }), [value])
  return (
    <View accessibilityRole="image" accessibilityLabel="UPI QR code" style={{ width: size, height: size, alignSelf: 'center' }}>
      <SvgXml xml={xml} width={size} height={size} />
    </View>
  )
}
