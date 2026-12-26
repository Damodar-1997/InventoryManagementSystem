import { AlertTriangle, CheckCircle2, Info } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

const styles = {
  error: { box: 'border-danger/20 bg-danger-container text-on-danger-container', icon: AlertTriangle },
  success: { box: 'border-success/20 bg-success-container text-on-success-container', icon: CheckCircle2 },
  info: { box: 'border-border bg-accent text-accent-foreground', icon: Info },
} as const

export function Alert({ variant = 'info', children, className }: { variant?: keyof typeof styles; children: ReactNode; className?: string }) {
  const { box, icon: Icon } = styles[variant]
  return (
    <div role={variant === 'error' ? 'alert' : 'status'} className={cn('flex items-start gap-2 rounded-md border px-3 py-2 text-sm', box, className)}>
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}
