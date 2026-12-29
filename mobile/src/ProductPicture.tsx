import { Image } from 'expo-image'
import { useEffect, useState } from 'react'
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native'
import { apiBaseUrl } from './config'
import { isLocalMode, localHandler, localPlace } from './localApi'
import { shopPictureUri } from './phoneOnly/shop/engine/catalog'
import { livePictureUri } from './phoneOnly/shop/phones/live'
import { currentAccessToken } from './session'
import { sheet } from './theme'

/**
 * A product's picture, like the tiles of the web billing counter. Pictures are served only with the user's token. The
 * phone keeps each one on its storage under the picture id (which changes when the picture is replaced), so a picture
 * seen once still shows without internet. No picture, or it cannot load: the product's initials on a colour.
 */
export function ProductPicture({ productId, imageId, name, size = 'tile', style }: {
  productId: string
  imageId: string | null
  name: string
  /** tile: the billing grid; small: a bill line. */
  size?: 'tile' | 'small'
  style?: StyleProp<ViewStyle>
}) {
  const [failed, setFailed] = useState<string | null>(null)
  const token = currentAccessToken()
  // The phone-only shop keeps its pictures in the app's own files (ADR 0020); a live staff phone fetches them from the
  // owner's phone and keeps them (design 11 §4).
  const local = isLocalMode()
  const live = localPlace() === 'live'
  const [liveUri, setLiveUri] = useState<{ imageId: string; uri: string | null } | null>(null)
  useEffect(() => {
    const handler = localHandler()
    if (!live || !imageId || !handler) return
    let current = true
    void livePictureUri(handler, productId, imageId).then((uri) => {
      if (current) setLiveUri({ imageId, uri })
    })
    return () => {
      current = false
    }
  }, [live, productId, imageId])
  const liveFile = live && liveUri?.imageId === imageId ? liveUri.uri : null
  const show = !!imageId && failed !== imageId && (!live || !!liveFile)

  return (
    <View style={[styles.box, style]}>
      {show ? (
        <Image
          source={
            local
              ? { uri: liveFile ?? shopPictureUri(imageId) }
              : {
                  uri: `${apiBaseUrl}/api/v1/products/${productId}/image?v=${encodeURIComponent(imageId)}`,
                  headers: token ? { Authorization: `Bearer ${token}` } : undefined,
                  cacheKey: `product:${productId}:${imageId}`,
                }
          }
          // Kept in memory too, so scrolling back does not read and decode the picture again (smooth, less battery).
          cachePolicy={local ? 'memory' : 'memory-disk'}
          contentFit="contain"
          recyclingKey={productId}
          transition={150}
          accessibilityIgnoresInvertColors
          style={styles.fill}
          onError={() => setFailed(imageId)}
        />
      ) : (
        <Initials name={name} small={size === 'small'} />
      )}
    </View>
  )
}

const tileColours = [
  { background: '#e0f2fe', text: '#075985' },
  { background: '#fef3c7', text: '#92400e' },
  { background: '#d1fae5', text: '#065f46' },
  { background: '#ffe4e6', text: '#9f1239' },
  { background: '#ede9fe', text: '#5b21b6' },
  { background: '#ffedd5', text: '#9a3412' },
]

/** The same initials and colours as the web tiles, so a product looks the same on both. */
function Initials({ name, small }: { name: string; small: boolean }) {
  const initials = name
    .split(/\s+/)
    .filter((word) => /\p{L}/u.test(word))
    .slice(0, 2)
    .map((word) => word[0]!.toUpperCase())
    .join('')
  let hash = 0
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) | 0
  const colour = tileColours[Math.abs(hash) % tileColours.length]!
  return (
    <View style={[styles.fill, styles.center, { backgroundColor: colour.background }]}>
      <Text style={[styles.initials, small && styles.initialsSmall, { color: colour.text }]}>{initials || '•'}</Text>
    </View>
  )
}

const styles = sheet(() => ({
  box: { overflow: 'hidden', backgroundColor: '#ffffff' },
  fill: StyleSheet.absoluteFill,
  center: { alignItems: 'center', justifyContent: 'center' },
  initials: { fontSize: 28, fontWeight: '700' },
  initialsSmall: { fontSize: 14 },
}))
