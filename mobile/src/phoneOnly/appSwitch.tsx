import type { Translate } from '@ims/shared'
import { useState } from 'react'
import { useT } from '../i18n'
import { ChoiceSheet, MoreRow } from '../MoreKit'
import { Button, Card, Muted, Title } from '../ui'
import { useOptionalAppMode, type AppMode } from './modeContext'
import { usePhoneSides, type PhoneSides } from './phoneSides'

/**
 * "Switch" (design 10 §5.8): goes to the sign-in of another part of the app on this phone: the shop, the app owner side,
 * the staff phone, or the server. Only what is set up on this phone is offered, and never the part that is open now.
 * Nothing is deleted: each part keeps its own data and asks for its own sign-in.
 *
 * `leave` signs this part out (the shop does), so coming back always starts at its sign-in page.
 */
function targetsOf(t: Translate, current: AppMode | null, sides: PhoneSides): { mode: AppMode; label: string }[] {
  const targets: { mode: AppMode; label: string }[] = []
  if (sides.shop && current !== 'shop') targets.push({ mode: 'shop', label: t('Shop on this phone') })
  if (sides.host && current !== 'host') targets.push({ mode: 'host', label: t('App owner') })
  if (sides.live && current !== 'live') targets.push({ mode: 'live', label: t('Staff phone (Wi-Fi)') })
  if (current !== 'server') targets.push({ mode: 'server', label: t('Server sign-in') })
  return targets
}

export function SwitchCard({ leave }: { leave?: () => Promise<void> }) {
  const t = useT()
  const appMode = useOptionalAppMode()
  const sides = usePhoneSides()
  const [busy, setBusy] = useState<AppMode | null>(null)
  if (!appMode || !sides) return null
  const targets = targetsOf(t, appMode.mode, sides)
  if (targets.length === 0) return null

  const go = async (mode: AppMode) => {
    setBusy(mode)
    // The other part opens first; then this one signs out, so its sign-in page never flashes.
    await appMode.setMode(mode)
    await leave?.().catch(() => undefined)
  }

  return (
    <Card>
      <Title>{t('Switch')}</Title>
      <Muted>{leave ? t('Sign out here and go to another sign-in page on this phone. Nothing is deleted.') : t('Go to another sign-in page on this phone. Nothing is deleted.')}</Muted>
      {targets.map((target) => (
        <Button key={target.mode} label={target.label} variant="outline" busy={busy === target.mode} disabled={busy !== null && busy !== target.mode} onPress={() => void go(target.mode)} />
      ))}
    </Card>
  )
}

/** The same as a row of More: it names where it can go, and a tap opens the choices in a sheet. */
export function SwitchRow({ leave }: { leave?: () => Promise<void> }) {
  const t = useT()
  const appMode = useOptionalAppMode()
  const sides = usePhoneSides()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  if (!appMode || !sides) return null
  const targets = targetsOf(t, appMode.mode, sides)
  if (targets.length === 0) return null

  const go = async (mode: AppMode) => {
    setBusy(true)
    await appMode.setMode(mode)
    await leave?.().catch(() => undefined)
  }

  return (
    <>
      <MoreRow icon="transfer" title={t('Switch')} subtitle={targets.map((target) => target.label).join(', ')} busy={busy} onPress={() => setOpen(true)} />
      <ChoiceSheet
        visible={open}
        title={t('Switch')}
        message={leave ? t('Sign out here and go to another sign-in page on this phone. Nothing is deleted.') : t('Go to another sign-in page on this phone. Nothing is deleted.')}
        choices={targets.map((target) => ({ key: target.mode, label: target.label, icon: target.mode === 'server' ? 'server' : target.mode === 'host' ? 'licence' : target.mode === 'live' ? 'phone' : 'shop', onPress: () => void go(target.mode) }))}
        onClose={() => setOpen(false)}
      />
    </>
  )
}
