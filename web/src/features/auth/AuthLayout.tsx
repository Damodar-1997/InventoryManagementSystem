import type { ReactNode } from 'react'
import { brandIcon as BrandIcon } from '@/app/navigation'
import { LanguagePicker } from '@/components/LanguagePicker'
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card'
import { useT } from '@/lib/i18n'

/** Centred card used by the sign-in, registration and first-sign-in screens. */
export function AuthLayout({ title, description, children, footer }: { title: string; description?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  const t = useT()
  return (
    <main className="relative flex min-h-full flex-col items-center justify-center gap-6 p-4">
      <LanguagePicker className="absolute top-3 right-3" />
      <div className="flex items-center gap-2 text-lg font-semibold">
        <BrandIcon className="size-7 text-primary" aria-hidden /> {t('Smart Inventory Management System')}
      </div>
      <Card className="w-full max-w-md">
        <CardHeader>
          <h1 className="text-lg font-semibold leading-none">{title}</h1>
          {description && <CardDescription>{description}</CardDescription>}
        </CardHeader>
        <CardContent className="space-y-4">{children}</CardContent>
      </Card>
      {footer && <div className="text-sm text-muted-foreground">{footer}</div>}
    </main>
  )
}
