import type { ReactNode } from 'react'
import { KeyboardAvoidingView, Platform, Pressable, Text, View } from 'react-native'
import { BrandHeader } from '../BrandHeader'
import { useT } from '../i18n'
import { Icon } from '../icons'
import { colors, font, radius, sheet, space } from '../theme'
import { useCopied } from '../copy'
import { Button, Muted, Screen } from '../ui'
import { shareText } from './platform'

/** Small pieces shared by the phone-only screens (shop and host). */

export function TextLink({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.linkBox} hitSlop={8}>
      <Text style={styles.link}>{label}</Text>
    </Pressable>
  )
}

/** A full-page form before sign-in: the navy-teal SIMS band, a big title, a line under it, then the content. */
export function Page({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen>
        <BrandHeader />
        <View style={styles.header}>
          <Text style={styles.brand}>{title}</Text>
          {subtitle ? <Muted>{subtitle}</Muted> : null}
        </View>
        {children}
      </Screen>
    </KeyboardAvoidingView>
  )
}

/** A code shown large, so it can be read out; a tap copies it ("Copied"), with a Share button. */
export function CodeBox({ label, code, shareMessage }: { label: string; code: string; shareMessage?: string }) {
  const t = useT()
  const { copied, copy } = useCopied()
  return (
    <View style={styles.codeBox}>
      <Text style={styles.codeLabel}>{label}</Text>
      <Pressable
        onPress={() => void copy(code)}
        accessibilityRole="button"
        accessibilityLabel={code.split('').join(' ')}
        accessibilityHint={t('Tap to copy')}
        style={({ pressed }) => [styles.codeTap, pressed && styles.pressed]}
      >
        <Text style={styles.code}>{code}</Text>
        <View style={styles.copyLine}>
          <Icon name={copied ? 'check' : 'copy'} size={16} color={colors.primary} />
          <Text style={styles.copyText}>{copied ? t('Copied') : t('Tap the code to copy it')}</Text>
        </View>
      </Pressable>
      {shareMessage ? <Button label={t('Share')} variant="outline" onPress={() => void shareText(shareMessage)} /> : null}
    </View>
  )
}

const styles = sheet(() => ({
  flex: { flex: 1 },
  header: { marginTop: space.sm, marginBottom: space.xs, gap: space.xs },
  brand: { fontSize: font.big, fontWeight: '800', color: colors.text },
  linkBox: { alignSelf: 'center', paddingVertical: space.sm },
  link: { color: colors.primary, fontWeight: '700', fontSize: font.body, textAlign: 'center' },
  codeBox: { backgroundColor: colors.primarySoft, borderRadius: radius.md, padding: space.lg, gap: space.sm, alignItems: 'stretch' },
  codeLabel: { color: colors.muted, fontSize: font.small, textAlign: 'center' },
  codeTap: { gap: space.xs, alignItems: 'center', paddingVertical: space.xs, borderRadius: radius.sm },
  pressed: { opacity: 0.6 },
  copyLine: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  copyText: { color: colors.primary, fontSize: font.small, fontWeight: '700' },
  code: { color: colors.text, fontSize: 26, fontWeight: '700', letterSpacing: 2, textAlign: 'center', fontFamily: Platform.select({ android: 'monospace', default: 'Menlo' }) },
}))
