import type { MeContext, SessionInfo } from '@ims/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { PageHeader, QueryState } from '@/components/common'
import { LanguagePicker } from '@/components/LanguagePicker'
import { Alert } from '@/components/ui/alert'
import { PictureField } from '@/components/pictures'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { BackupCodesForm, ChangePasswordForm, DisableTwoFactorForm, MoveAuthenticatorForm, TwoFactorSetupForm } from '@/features/auth/SecurityForms'
import { Switch } from '@/components/ui/switch'
import { StylePicker } from './StylePicker'
import { ThemePicker } from './ThemePicker'
import { SessionTable } from '@/features/users/UserDetailPage'
import { useMeContext } from '@/lib/access'
import { api, errorMessage } from '@/lib/api'
import { initialsOf } from '@/lib/pictures'
import { meContextKey } from '@/lib/queryClient'
import { useT } from '@/lib/i18n'

const sessionsKey = ['auth', 'sessions'] as const

/**
 * Two-factor sign-in with an on/off switch. On: backup codes and Move to a new phone show below. Off: they are hidden,
 * and switching on shows the set-up. Optional for everyone, the Super Admin included.
 */
function TwoFactorCard({ me, available }: { me: MeContext['user']; available: boolean }) {
  const t = useT()
  const queryClient = useQueryClient()
  const [settingUp, setSettingUp] = useState(false)
  const [turningOff, setTurningOff] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const enabled = me.twoFactorEnabled
  const refresh = () => void queryClient.invalidateQueries({ queryKey: meContextKey })

  const onSwitch = (on: boolean) => {
    setMessage(null)
    if (enabled) setTurningOff(!on)
    else setSettingUp(on)
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1.5">
            <CardTitle className="flex items-center gap-2">
              {t('Two-factor sign-in')} {enabled ? <Badge variant="success">{t('On')}</Badge> : <Badge>{t('Off')}</Badge>}
            </CardTitle>
            <CardDescription>{t('A code from an authenticator app on your phone, asked for at every sign-in.')}</CardDescription>
          </div>
          <Switch
            aria-label="Two-factor sign-in"
            checked={enabled ? !turningOff : settingUp}
            disabled={!enabled && !available}
            onCheckedChange={onSwitch}
          />
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {message && <Alert variant="success">{message}</Alert>}
        {!enabled && !available && <p className="text-sm text-muted-foreground">{t('Two-factor sign-in is not turned on for your business.')}</p>}
        {!enabled && available && !settingUp && <p className="text-sm text-muted-foreground">{t('Switch it on to set it up.')}</p>}
        {!enabled && settingUp && (
          <div className="max-w-md">
            <TwoFactorSetupForm
              onDone={() => {
                setSettingUp(false)
                setMessage('Two-factor sign-in is on. Now make your backup codes.')
                refresh()
              }}
            />
          </div>
        )}
        {enabled && turningOff && (
          <div className="max-w-md">
            <DisableTwoFactorForm
              platform={me.isPlatformAdmin}
              onCancel={() => setTurningOff(false)}
              onDone={() => {
                setTurningOff(false)
                setMessage('Two-factor sign-in is off.')
                refresh()
              }}
            />
          </div>
        )}
        {enabled && !turningOff && <TwoFactorTools userName={me.userName} backupCodesLeft={me.backupCodesLeft ?? 0} />}
      </CardContent>
    </Card>
  )
}

/** With two-factor on: backup codes for a lost phone, and moving the authenticator to a new phone. */
function TwoFactorTools({ userName, backupCodesLeft }: { userName: string; backupCodesLeft: number }) {
  const queryClient = useQueryClient()
  const [open, setOpen] = useState<'codes' | 'move' | null>(null)
  const [moved, setMoved] = useState(false)
  const refresh = () => void queryClient.invalidateQueries({ queryKey: meContextKey })

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">Two-factor sign-in is protecting your account.</p>
      {moved && <Alert variant="success">Moved to the new phone. The old phone's codes no longer work, and your other devices were signed out.</Alert>}

      <div className="space-y-2 rounded-md border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="font-medium">Backup codes</p>
            <p className="text-sm text-muted-foreground">
              {backupCodesLeft === 0 ? 'You have no backup codes.' : `${backupCodesLeft} of 10 unused codes left.`} If your phone is lost, a backup code signs you in once.
            </p>
          </div>
          {open !== 'codes' && (
            <Button variant={backupCodesLeft <= 3 ? 'default' : 'outline'} onClick={() => setOpen('codes')}>
              {backupCodesLeft === 0 ? 'Make backup codes' : 'Make new backup codes'}
            </Button>
          )}
        </div>
        {backupCodesLeft <= 3 && open !== 'codes' && (
          <Alert variant="error">{backupCodesLeft === 0 ? 'Make backup codes now' : 'Only a few backup codes are left. Make new ones'}, or a lost phone could lock you out.</Alert>
        )}
        {open === 'codes' && (
          <div className="max-w-md">
            <BackupCodesForm
              userName={userName}
              onDone={() => {
                setOpen(null)
                refresh()
              }}
            />
          </div>
        )}
      </div>

      <div className="space-y-2 rounded-md border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="font-medium">Move to a new phone</p>
            <p className="text-sm text-muted-foreground">Set up the authenticator on a new phone. The old phone works until the new one is confirmed.</p>
          </div>
          {open !== 'move' && (
            <Button
              variant="outline"
              onClick={() => {
                setMoved(false)
                setOpen('move')
              }}
            >
              Move to a new phone
            </Button>
          )}
        </div>
        {open === 'move' && (
          <div className="max-w-md">
            <MoveAuthenticatorForm
              onDone={() => {
                setOpen(null)
                setMoved(true)
                refresh()
                void queryClient.invalidateQueries({ queryKey: sessionsKey })
              }}
            />
          </div>
        )}
      </div>
    </div>
  )
}

export function AccountPage() {
  const t = useT()
  const queryClient = useQueryClient()
  const { data: me } = useMeContext()
  // Business users need the TWO_FACTOR feature to set it up (the API checks too); Super Admins always can.
  const twoFactorAvailable = !!me && (me.user.isPlatformAdmin || me.enabledFeatures.includes('TWO_FACTOR'))
  const sessions = useQuery({ queryKey: sessionsKey, queryFn: () => api.getJson<SessionInfo[]>('/api/v1/auth/sessions') })
  const revoke = useMutation({
    mutationFn: (session: SessionInfo) => api.send('DELETE', `/api/v1/auth/sessions/${session.sessionId}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: sessionsKey }),
  })

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PageHeader title={t('My account')} description={me ? `${me.user.fullName} · ${me.user.userName}${me.user.email ? ` · ${me.user.email}` : ''}` : undefined} />
      {me?.tenant && (
        // Platform administrators belong to no business, so they have no stored picture.
        <Card>
          <CardContent className="pt-5">
            <PictureField
              label="Profile picture"
              hint="Shown in the menu and to your administrators. JPEG, PNG or WebP, up to 2 MB."
              path="/api/v1/me/photo"
              pictureId={me.user.photoId}
              uploadPath="/api/v1/me/photo"
              canEdit
              round
              fallback={<span className="text-xl font-semibold text-muted-foreground">{initialsOf(me.user.fullName) || '?'}</span>}
              onChanged={() => void queryClient.invalidateQueries({ queryKey: meContextKey })}
            />
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader>
          <CardTitle>{t('Language')}</CardTitle>
          <CardDescription>{t('The language of the screens, for you only. It is the same on the website and the phone app.')}</CardDescription>
        </CardHeader>
        <CardContent>
          <LanguagePicker />
        </CardContent>
      </Card>
      <ThemePicker />
      <StylePicker />
      <Card>
        <CardHeader>
          <CardTitle>{t('Password')}</CardTitle>
          <CardDescription>{t('Changing it signs you out on your other devices.')}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="max-w-md">
            <ChangePasswordForm showSuccess onDone={() => void queryClient.invalidateQueries({ queryKey: sessionsKey })} />
          </div>
        </CardContent>
      </Card>
      {me && <TwoFactorCard me={me.user} available={twoFactorAvailable} />}
      <Card>
        <CardHeader>
          <CardTitle>{t('Where you are signed in')}</CardTitle>
          <CardDescription>{t('Sign out a device you no longer use or do not recognise.')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {revoke.error && <Alert variant="error">{errorMessage(revoke.error)}</Alert>}
          <QueryState query={sessions}>{(data) => <SessionTable sessions={data} onRevoke={(session) => revoke.mutate(session)} />}</QueryState>
        </CardContent>
      </Card>
    </div>
  )
}
