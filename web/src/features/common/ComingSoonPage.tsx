import { Construction } from 'lucide-react'
import { Link, useLocation } from 'react-router'
import { findNavItem } from '@/app/navigation'
import { buttonVariants } from '@/components/ui/button-variants'

/** Placeholder for modules that are designed but not built yet; says which phase delivers them. */
export function ComingSoonPage() {
  const { pathname } = useLocation()
  const item = findNavItem(pathname)

  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 py-16 text-center">
      <Construction className="size-10 text-muted-foreground" aria-hidden />
      <h1 className="text-xl font-semibold">{item?.label ?? 'This page'} is not built yet</h1>
      <p className="text-sm text-muted-foreground">
        {item ? `It is scheduled for Phase ${item.phase} of the roadmap.` : 'This address does not match any screen.'}
      </p>
      <Link to="/" className={buttonVariants({ variant: 'outline' })}>
        Back to dashboard
      </Link>
    </div>
  )
}
