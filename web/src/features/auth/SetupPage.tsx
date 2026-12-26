import { Navigate, useNavigate } from 'react-router'
import { Button } from '@/components/ui/button'
import { auth, useAuth } from '@/lib/auth'
import { AuthLayout } from './AuthLayout'
import { ChangePasswordForm, TwoFactorSetupForm } from './SecurityForms'

/**
 * First sign-in steps the server insists on (a limited token allows nothing else): replace a temporary password, and
 * for Super Admins enrol two-factor sign-in.
 */
export function SetupPage() {
  const { status, requires } = useAuth()
  const navigate = useNavigate()

  if (status !== 'limited') return <Navigate to={status === 'signedIn' ? '/' : '/login'} replace />

  const next = (tokens: { requires: string | null }) => {
    if (!tokens.requires) navigate('/', { replace: true })
  }
  const signOut = (
    <Button variant="ghost" size="sm" onClick={() => void auth.logout()}>
      Sign out
    </Button>
  )

  return requires === 'password_change' ? (
    <AuthLayout title="Choose a new password" description="You signed in with a temporary password. Choose your own to continue." footer={signOut}>
      <ChangePasswordForm onDone={next} submitLabel="Save and continue" />
    </AuthLayout>
  ) : (
    <AuthLayout title="Turn on two-factor sign-in" description="Platform administrators must use an authenticator app as a second step." footer={signOut}>
      <TwoFactorSetupForm onDone={next} />
    </AuthLayout>
  )
}
