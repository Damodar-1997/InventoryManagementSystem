import { LogOut, Menu, X } from 'lucide-react'
import { useState } from 'react'
import { Link, NavLink, Outlet, useNavigate } from 'react-router'
import { LanguagePicker } from '@/components/LanguagePicker'
import { Avatar } from '@/components/pictures'
import { Button } from '@/components/ui/button'
import { allows, useMeContext } from '@/lib/access'
import { auth } from '@/lib/auth'
import { useBusinessWords, useServerLanguage, useT } from '@/lib/i18n'
import { NotificationBell } from '@/features/notifications/NotificationBell'
import { usePicture } from '@/lib/pictures'
import { cn } from '@/lib/utils'
import { AppLogo } from '@/components/AppLogo'
import { type NavItem, navigation, platformNavigation } from './navigation'

function NavList({ items, onNavigate }: { items: readonly NavItem[]; onNavigate: () => void }) {
  const t = useT()
  return (
    <ul className="space-y-1">
      {items.map((item) => (
        <li key={item.path}>
          <NavLink
            to={item.path}
            end={item.path === '/' || item.path === '/platform'}
            onClick={onNavigate}
            className={({ isActive }) =>
              cn(
                'flex items-center gap-2.5 rounded-md px-4 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground',
                isActive && 'bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground',
              )
            }
          >
            <item.icon className="size-5 shrink-0" aria-hidden />
            {t(item.label)}
          </NavLink>
        </li>
      ))}
    </ul>
  )
}

/** "Rajeshwari Nair" → "RN", for the avatar. */
export function AppLayout() {
  const [mobileOpen, setMobileOpen] = useState(false)
  const navigate = useNavigate()
  const { data: me } = useMeContext()
  const t = useT()
  // The signed-in user's own language, the same on every device.
  useServerLanguage(me?.user.language)
  // The business's own words (ADR 0032): "Menu" for a restaurant, "Parties" for a wholesaler.
  useBusinessWords(me?.tenant?.businessType)

  // Menus follow /me/context: the business's enabled features AND the user's permissions (docs/design/06 §2).
  const tenantItems = me?.tenant ? navigation.filter((item) => allows(me, item)) : []
  const platformItems = me?.user.isPlatformAdmin ? platformNavigation.filter((item) => allows(me, item)) : []
  const branch = me?.branches.find((b) => b.id === me.defaultBranchId) ?? me?.branches.find((b) => b.isDefault)
  const close = () => setMobileOpen(false)

  const logout = async () => {
    await auth.logout()
    navigate('/login', { replace: true })
  }

  return (
    <div className="flex h-full">
      {/* Sidebar: fixed on desktop, drawer below the lg breakpoint */}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r bg-card transition-transform lg:static lg:translate-x-0',
          mobileOpen ? 'translate-x-0' : '-translate-x-full',
        )}
        aria-label={t('Sidebar')}
      >
        <div className="flex h-16 items-center gap-2 border-b px-6">
          <BusinessMark logoId={me?.tenant?.logoId} />
          <span className="min-w-0 truncate font-heading leading-tight font-semibold" data-testid="business-name">
            {me?.tenant?.displayName ?? t('Platform administration')}
          </span>
          <Button variant="ghost" size="icon" className="ml-auto lg:hidden" onClick={close} aria-label={t('Close menu')}>
            <X />
          </Button>
        </div>
        <nav className="flex-1 space-y-4 overflow-y-auto p-4" aria-label={t('Main navigation')}>
          {platformItems.length > 0 && (
            <div className="space-y-1">
              <p className="px-3 pt-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">{t('Platform')}</p>
              <NavList items={platformItems} onNavigate={close} />
            </div>
          )}
          {tenantItems.length > 0 && <NavList items={tenantItems} onNavigate={close} />}
        </nav>
        <div className="space-y-1 border-t p-4">
          <NavLink
            to="/account"
            onClick={close}
            className={({ isActive }) => cn('flex items-center gap-2.5 rounded-md bg-muted p-2 text-sm hover:bg-accent', isActive && 'ring-1 ring-primary')}
          >
            <Avatar path="/api/v1/me/photo" pictureId={me?.user.photoId} name={me?.user.fullName} />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{me?.user.fullName ?? t('My account')}</span>
              <span className="block truncate text-xs text-muted-foreground">{me?.user.userName}</span>
            </span>
          </NavLink>
          <Button variant="ghost" className="w-full justify-start gap-3 text-muted-foreground" onClick={() => void logout()}>
            <LogOut aria-hidden /> {t('Logout')}
          </Button>
        </div>
      </aside>

      {mobileOpen && <div className="fixed inset-0 z-30 bg-black/30 lg:hidden" onClick={close} aria-hidden />}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center gap-3 border-b bg-card px-4 lg:px-6">
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setMobileOpen(true)} aria-label={t('Open menu')}>
            <Menu />
          </Button>
          <p className="min-w-0 truncate text-sm text-muted-foreground" data-testid="context-label">
            {me?.tenant ? (
              <>
                <span className="font-medium text-foreground">{me.tenant.displayName}</span>
                {branch && <> · {branch.name}</>}
              </>
            ) : (
              <span className="font-medium text-foreground">{t('Platform administration')}</span>
            )}
          </p>
          <div className="ml-auto flex items-center gap-2">
            <LanguagePicker />
            {me?.tenant && <NotificationBell />}
          </div>
          <Link to="/account" className="hidden text-sm text-muted-foreground hover:text-foreground sm:block">
            {me?.user.userName}
          </Link>
        </header>
        <main className="flex-1 overflow-y-auto p-4 lg:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  )
}

/** The business's own logo in the sidebar, or the app icon when it has none (and for the platform). */
function BusinessMark({ logoId }: { logoId: string | null | undefined }) {
  const logo = usePicture('/api/v1/me/logo', logoId)
  return logo ? (
    <img src={logo} alt="" className="size-10 shrink-0 rounded-md border bg-white object-contain p-0.5" data-testid="business-logo" />
  ) : (
    <AppLogo className="size-10" />
  )
}
