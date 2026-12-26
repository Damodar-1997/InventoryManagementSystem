import type { SessionInfo } from '@ims/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { PageHeader, QueryState } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { ChangePasswordForm, TwoFactorSetupForm } from '@/features/auth/SecurityForms'
import { SessionTable } from '@/features/users/UserDetailPage'
import { useMeContext } from '@/lib/access'
import { api, errorMessage } from '@/lib/api'
import { meContextKey } from '@/lib/queryClient'

const sessionsKey = ['auth', 'sessions'] as const

export function AccountPage() {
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
      <PageHeader title="My account" description={me ? `${me.user.fullName} · ${me.user.userName}${me.user.email ? ` · ${me.user.email}` : ''}` : undefined} />
      <Card>
        <CardHeader>
          <CardTitle>Password</CardTitle>
          <CardDescription>Changing it signs you out on your other devices.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="max-w-md">
            <ChangePasswordForm showSuccess onDone={() => void queryClient.invalidateQueries({ queryKey: sessionsKey })} />
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            Two-factor sign-in {me?.user.twoFactorEnabled ? <Badge variant="success">On</Badge> : <Badge>Off</Badge>}
          </CardTitle>
          <CardDescription>A code from an authenticator app on your phone, asked for at every sign-in.</CardDescription>
        </CardHeader>
        <CardContent>
          {me?.user.twoFactorEnabled ? (
            <p className="text-sm text-muted-foreground">Two-factor sign-in is protecting your account.</p>
          ) : twoFactorAvailable ? (
            <div className="max-w-md">
              <TwoFactorSetupForm onDone={() => void queryClient.invalidateQueries({ queryKey: meContextKey })} />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Two-factor sign-in is not turned on for your business.</p>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Where you are signed in</CardTitle>
          <CardDescription>Sign out a device you no longer use or do not recognise.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {revoke.error && <Alert variant="error">{errorMessage(revoke.error)}</Alert>}
          <QueryState query={sessions}>{(data) => <SessionTable sessions={data} onRevoke={(session) => revoke.mutate(session)} />}</QueryState>
        </CardContent>
      </Card>
    </div>
  )
}
