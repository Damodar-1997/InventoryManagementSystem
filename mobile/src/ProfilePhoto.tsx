import { Image } from 'expo-image'
import { useState } from 'react'
import { Alert, Text, View } from 'react-native'
import { apiBaseUrl } from './config'
import { messageOf } from './errors'
import { useT } from './i18n'
import { isLocalMode, localPlace } from './localApi'
import { ChoiceSheet, type Choice } from './MoreKit'
import { shopPictureUri } from './phoneOnly/shop/engine/catalog'
import { pickPicture, type PictureSource } from './pictures'
import { currentAccessToken } from './session'
import { colors, sheet, space } from './theme'
import { Button, ErrorBox } from './ui'

/**
 * A person's profile picture in a circle, or their initials when they have none. In the phone-only shop the picture is
 * a file on the phone; on the server it is fetched with the user's token and kept, keyed by its id (which changes when
 * the picture is replaced). A live staff phone keeps no files, so it shows the initials.
 */
export function Avatar({ userId, photoId, name, size = 64, self = false }: { userId: string; photoId: string | null | undefined; name: string; size?: number; self?: boolean }) {
  const [failed, setFailed] = useState<string | null>(null)
  const local = isLocalMode()
  const show = !!photoId && failed !== photoId && !(local && localPlace() === 'live')
  const token = currentAccessToken()
  const circle = { width: size, height: size, borderRadius: size / 2 }
  return (
    <View style={[styles.circle, circle]}>
      {show ? (
        <Image
          source={
            local
              ? { uri: shopPictureUri(photoId) }
              : {
                  uri: `${apiBaseUrl}/api/v1/${self ? 'me/photo' : `users/${userId}/photo`}?v=${encodeURIComponent(photoId)}`,
                  headers: token ? { Authorization: `Bearer ${token}` } : undefined,
                  cacheKey: `photo:${userId}:${photoId}`,
                }
          }
          cachePolicy={local ? 'memory' : 'memory-disk'}
          contentFit="cover"
          accessibilityIgnoresInvertColors
          style={circle}
          onError={() => setFailed(photoId)}
        />
      ) : (
        <Text style={[styles.initials, { fontSize: size * 0.38 }]}>{initialsOf(name)}</Text>
      )}
    </View>
  )
}

function initialsOf(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter((word) => /\p{L}/u.test(word))
      .slice(0, 2)
      .map((word) => word[0]!.toUpperCase())
      .join('') || '•'
  )
}

/**
 * The picture with Take photo, Choose photo and Remove. `save` stores it (a small file made on the phone, or null to
 * take it away); without `save` (a new person not saved yet) the chosen picture is handed to `onPicked` instead.
 */
export function PhotoPicker({ userId, photoId, pickedUri, name, self, save, onPicked, onSaved }: {
  userId: string
  photoId: string | null | undefined
  /** A picture chosen but not saved yet (adding a person). */
  pickedUri?: string | null
  name: string
  self?: boolean
  save?: (uri: string | null) => Promise<void>
  onPicked?: (uri: string | null) => void
  onSaved?: () => void
}) {
  const t = useT()
  const [busy, setBusy] = useState<PictureSource | 'remove' | null>(null)
  const [error, setError] = useState<string | null>(null)

  const run = async (action: PictureSource | 'remove') => {
    setError(null)
    setBusy(action)
    try {
      const uri = action === 'remove' ? null : await pickPicture(action, 'profile')
      if (action !== 'remove' && !uri) return
      if (save) {
        await save(uri)
        onSaved?.()
      } else {
        onPicked?.(uri)
      }
    } catch (e) {
      setError(t(messageOf(e)))
    } finally {
      setBusy(null)
    }
  }
  const has = !!pickedUri || !!photoId
  return (
    <View style={styles.picker}>
      <View style={styles.center}>
        {pickedUri ? <Image source={{ uri: pickedUri }} contentFit="cover" style={styles.picked} accessibilityLabel={t('The chosen picture')} /> : <Avatar userId={userId} photoId={photoId} name={name} size={96} self={self} />}
      </View>
      <View style={styles.row}>
        <Button label={t('Take photo')} variant="outline" style={styles.flex} busy={busy === 'camera'} disabled={busy !== null} onPress={() => void run('camera')} />
        <Button label={t('Choose photo')} variant="outline" style={styles.flex} busy={busy === 'library'} disabled={busy !== null} onPress={() => void run('library')} />
      </View>
      {has ? (
        <Button
          label={t('Remove picture')}
          variant="outline"
          busy={busy === 'remove'}
          disabled={busy !== null}
          onPress={() =>
            save
              ? Alert.alert(t('Remove the picture?'), t('Your initials show instead.'), [
                  { text: t('Cancel'), style: 'cancel' },
                  { text: t('Remove'), style: 'destructive', onPress: () => void run('remove') },
                ])
              : void run('remove')
          }
        />
      ) : null}
      <ErrorBox message={error} />
    </View>
  )
}

/**
 * Take photo, Choose photo and Remove in a sheet from the bottom, for the picture in the More header. `save` stores the
 * new picture (or null to remove it); a problem is told in a message.
 */
export function PhotoSheet({ visible, hasPhoto, save, onClose, onBusy }: {
  visible: boolean
  hasPhoto: boolean
  save: (uri: string | null) => Promise<void>
  onClose: () => void
  /** True while the picture is being saved (the header can show it). */
  onBusy?: (busy: boolean) => void
}) {
  const t = useT()
  const run = async (action: PictureSource | 'remove') => {
    try {
      const uri = action === 'remove' ? null : await pickPicture(action, 'profile')
      if (action !== 'remove' && !uri) return
      onBusy?.(true)
      await save(uri)
    } catch (e) {
      Alert.alert(t('Profile picture'), t(messageOf(e)))
    } finally {
      onBusy?.(false)
    }
  }
  const choices: Choice[] = [
    { key: 'camera', label: t('Take photo'), icon: 'camera', onPress: () => void run('camera') },
    { key: 'library', label: t('Choose photo'), icon: 'gallery', onPress: () => void run('library') },
  ]
  if (hasPhoto) {
    choices.push({
      key: 'remove',
      label: t('Remove picture'),
      icon: 'trash',
      danger: true,
      onPress: () =>
        Alert.alert(t('Remove the picture?'), t('Your initials show instead.'), [
          { text: t('Cancel'), style: 'cancel' },
          { text: t('Remove'), style: 'destructive', onPress: () => void run('remove') },
        ]),
    })
  }
  return <ChoiceSheet visible={visible} title={t('Profile picture')} choices={choices} onClose={onClose} />
}

const styles = sheet(() => ({
  circle: { overflow: 'hidden', backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  initials: { color: colors.primary, fontWeight: '700' },
  picker: { gap: space.sm },
  center: { alignItems: 'center' },
  picked: { width: 96, height: 96, borderRadius: 48 },
  row: { flexDirection: 'row', gap: space.sm },
  flex: { flex: 1 },
}))
