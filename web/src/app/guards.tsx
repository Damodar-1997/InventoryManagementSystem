import { Lock } from 'lucide-react'
import { type ReactNode, useEffect } from 'react'
import { Link, Navigate, Outlet, useLocation } from 'react-router'
import { Spinner } from '@/components/common'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { buttonVariants } from '@/components/ui/button-variants'
import { allows, type Requirement, useMeContext } from '@/lib/access'
import { errorMessage } from '@/lib/api'
import { auth, useAuth } from '@/lib/auth'

/** Restores the session from the refresh cookie once, when the app loads. */
export function SessionBootstrap() {
  useEffect(() => {
    if (auth.state.status === 'loading') void auth.refresh()
  }, [])
  return <Outlet />
}

function FullPageSpinner() {
  return (
    <div className="flex h-full items-center justify-center">
      <Spinner label="Loading your account…" />
    </div>
  )
}

/** Pages for signed-in users. Limited tokens (temporary password, missing two-factor) go to /setup first. */
export function RequireSession() {
  const { status } = useAuth()
  const location = useLocation()
  const me = useMeContext()

  if (status === 'loading') return <FullPageSpinner />
  if (status === 'signedOut') return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />
  if (status === 'limited') return <Navigate to="/setup" replace />
  if (me.isPending) return <FullPageSpinner />
  if (me.error) {
    return (
      <div className="mx-auto flex max-w-md flex-col gap-3 py-16">
        <Alert variant="error">{errorMessage(me.error)}</Alert>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => void me.refetch()}>
            Try again
          </Button>
          <Button variant="ghost" onClick={() => void auth.logout()}>
            Sign out
          </Button>
        </div>
      </div>
    )
  }
  return <Outlet />
}

/** Sign-in pages: someone already signed in goes to the app. */
export function GuestOnly() {
  const { status } = useAuth()
  if (status === 'loading') return <FullPageSpinner />
  if (status === 'signedIn') return <Navigate to="/" replace />
  if (status === 'limited') return <Navigate to="/setup" replace />
  return <Outlet />
}

/**
 * Hides a page the business has not enabled or the user may not use. This is for clarity only: the API refuses the
 * same requests (feature_disabled / permission_denied) whatever the browser shows.
 */
export function RequireAccess({ children, ...requirement }: Requirement & { children: ReactNode }) {
  const { data } = useMeContext()
  if (allows(data, requirement)) return <>{children}</>
  const featureOff = requirement.feature !== undefined && !data?.enabledFeatures.includes(requirement.feature)
  return <AccessDenied reason={featureOff ? 'feature' : 'permission'} />
}

export function AccessDenied({ reason }: { reason: 'feature' | 'permission' }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 py-16 text-center">
      <Lock className="size-10 text-muted-foreground" aria-hidden />
      <h1 className="text-xl font-semibold">{reason === 'feature' ? 'This feature is not enabled' : 'You do not have access to this page'}</h1>
      <p className="text-sm text-muted-foreground">
        {reason === 'feature'
          ? 'It is not part of your business account. Contact support to enable it.'
          : 'Ask your business administrator if you need it.'}
      </p>
      <Link to="/" className={buttonVariants({ variant: 'outline' })}>
        Back to home
      </Link>
    </div>
  )
}
