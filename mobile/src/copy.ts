import * as Clipboard from 'expo-clipboard'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Platform, ToastAndroid } from 'react-native'
import { useT } from './i18n'

/**
 * Copies a code to the phone's clipboard and says so: a short toast on Android. Returns false when the phone would
 * not copy it. The code is copied as shown, dashes too: every code box in the app accepts it that way.
 */
export async function copyCode(text: string, copiedMessage: string): Promise<boolean> {
  try {
    await Clipboard.setStringAsync(text)
  } catch {
    return false
  }
  if (Platform.OS === 'android') ToastAndroid.show(copiedMessage, ToastAndroid.SHORT)
  return true
}

/** "Copied" for two seconds after a tap, for the screen (iPhones have no toast). */
export function useCopied() {
  const t = useT()
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )
  const copy = useCallback(
    async (text: string) => {
      if (!(await copyCode(text, t('Copied')))) return
      setCopied(true)
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopied(false), 2000)
    },
    [t],
  )
  return { copied, copy }
}
