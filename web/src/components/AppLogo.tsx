import { cn } from '@/lib/utils'

/** The app's own logo (SIMS, docs/brand/sims-logo.png), served as /logo.jpg: on the sign-in pages and in the sidebar. */
export function AppLogo({ className }: { className?: string }) {
  return <img src="/logo.jpg" alt="" width={160} height={160} className={cn('shrink-0 rounded-md object-cover', className)} data-testid="app-logo" />
}
