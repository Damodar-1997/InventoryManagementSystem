import { File, Paths } from 'expo-file-system'
import * as Sharing from 'expo-sharing'

/** Sync and pairing files (design 11 §3, §5.5): written to the cache and handed to the share box (Quick Share, WhatsApp…). */

export async function shareTextFile(fileName: string, text: string, title: string): Promise<boolean> {
  const file = new File(Paths.cache, fileName)
  if (file.exists) file.delete()
  file.create()
  await file.write(text)
  if (!(await Sharing.isAvailableAsync())) return false
  await Sharing.shareAsync(file.uri, { mimeType: 'application/octet-stream', dialogTitle: title, UTI: 'public.data' })
  return true
}

/** Lets the person choose a file on the phone; null when they cancel. */
export async function pickTextFile(): Promise<{ text: string; name: string } | null> {
  const picked = await File.pickFileAsync({ mimeTypes: ['*/*'] })
  if (picked.canceled) return null
  return { text: await picked.result.text(), name: picked.result.name }
}
