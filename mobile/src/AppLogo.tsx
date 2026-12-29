import { Image } from 'expo-image'
import { StyleSheet } from 'react-native'
import { radius } from './theme'

/** The app's own logo (SIMS, docs/brand/sims-logo.png), on the sign-in and start screens. A 240 px JPEG, about 22 KB. */
const logo = require('../assets/logo.jpg') as number

export function AppLogo({ size = 88 }: { size?: number }) {
  return <Image source={logo} style={[styles.logo, { width: size, height: size }]} contentFit="cover" accessibilityIgnoresInvertColors accessible={false} />
}

const styles = StyleSheet.create({
  logo: { borderRadius: radius.md, alignSelf: 'flex-start' },
})
