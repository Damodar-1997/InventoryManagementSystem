import { LogOut, Menu, UserRound, X } from 'lucide-react'
import { useState } from 'react'
import { Link, NavLink, Outlet, useNavigate } from 'react-router'
import { Button } from '@/components/ui/button'
import { allows, useMeContext } from '@/lib/access'
import { auth } from '@/lib/auth'
import { cn } from '@/lib/utils'
import { brandIcon as BrandIcon, type NavItem, navigation, platformNavigation } from './navigation'

function NavList({ items, onNavigate }: { items: readonly NavItem[]; onNavigate: () => void }) {
  return (
    <ul className="space-y-0.5">
      {items.map((item) => (
        <li key={item.path}>
          <NavLink
            to={item.path}
            end={item.path === '/'}
            onClick={onNavigate}
            className={({ isActive }) =>
              cn(
                'flex items-center gap-3 rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground',
                isActive && 'bg-accent font-medium text-accent-foreground',
              )
            }
          >
            <item.icon className="size-4 shrink-0" aria-hidden />
            {item.label}
          </NavLink>
        </li>
      ))}
    </ul>
  )
}

export function AppLayout() {
  const [mobileOpen, setMobileOpen] = useState(false)
  const navigate = useNavigate()
  const { data: me } = useMeContext()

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
        aria-label="Sidebar"
      >
        <div className="flex h-14 items-center gap-2 border-b px-4">
          <BrandIcon className="size-6 text-primary" aria-hidden />
          <span className="font-semibold">Inventory</span>
          <Button variant="ghost" size="icon" className="ml-auto lg:hidden" onClick={close} aria-label="Close menu">
            <X />
          </Button>
        </div>
        <nav className="flex-1 space-y-4 overflow-y-auto p-2" aria-label="Main navigation">
          {platformItems.length > 0 && (
            <div className="space-y-1">
              <p className="px-3 pt-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">Platform</p>
              <NavList items={platformItems} onNavigate={close} />
            </div>
          )}
          {tenantItems.length > 0 && <NavList items={tenantItems} onNavigate={close} />}
        </nav>
        <div className="space-y-0.5 border-t p-2">
          <NavLink
            to="/account"
            onClick={close}
            className={({ isActive }) =>
              cn('flex items-center gap-3 rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-accent', isActive && 'bg-accent font-medium text-accent-foreground')
            }
          >
            <UserRound className="size-4" aria-hidden />
            <span className="min-w-0 flex-1 truncate">{me?.user.fullName ?? 'My account'}</span>
          </NavLink>
          <Button variant="ghost" className="w-full justify-start gap-3 text-muted-foreground" onClick={() => void logout()}>
            <LogOut aria-hidden /> Logout
          </Button>
        </div>
      </aside>

      {mobileOpen && <div className="fixed inset-0 z-30 bg-black/30 lg:hidden" onClick={close} aria-hidden />}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-3 border-b bg-card px-4">
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open menu">
            <Menu />
          </Button>
          <p className="min-w-0 truncate text-sm text-muted-foreground" data-testid="context-label">
            {me?.tenant ? (
              <>
                <span className="font-medium text-foreground">{me.tenant.displayName}</span>
                {branch && <> · {branch.name}</>}
              </>
            ) : (
              <span className="font-medium text-foreground">Platform administration</span>
            )}
          </p>
          <Link to="/account" className="ml-auto hidden text-sm text-muted-foreground hover:text-foreground sm:block">
            {me?.user.userName}
          </Link>
        </header>
        <main className="flex-1 overflow-y-auto p-4 md:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
