import type { ReactNode } from 'react'
import { AppLogo } from '@/components/AppLogo'
import { LanguagePicker } from '@/components/LanguagePicker'
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card'
import { useT } from '@/lib/i18n'

/**
 * The sign-in, registration and first-sign-in screens (docs/design/06 §6.8): on a wide screen the SIMS picture
 * (public/login-art.webp, the owner's design) on the left and the white card on the right; on a narrow screen only the
 * card, on the same navy-teal background, so a phone browser loads no big picture.
 */
export function AuthLayout({ title, description, children, footer }: { title: string; description?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  const t = useT()
  return (
    <main className="flex min-h-full bg-[linear-gradient(135deg,#0b1f4d_0%,#0d3b66_55%,#0f766e_100%)] lg:bg-background">
      <aside className="relative hidden overflow-hidden bg-[#0b1f4d] lg:block lg:w-[56%] lg:rounded-r-[3rem]">
        <img
          src="/login-art.webp"
          alt={t('SIMS, Smart Inventory Management System: stock, billing, reports, many businesses, on the web and the phone.')}
          className="absolute inset-0 size-full object-cover object-left"
          decoding="async"
        />
      </aside>
      <section className="relative flex flex-1 flex-col items-center justify-center p-4 py-16 sm:p-8">
        <LanguagePicker className="absolute top-3 right-3" />
        <Card className="w-full max-w-md rounded-2xl shadow-xl">
          <div className="flex items-center justify-center gap-3 border-b px-6 pt-6 pb-5">
            <AppLogo className="size-16 rounded-xl" />
            <span className="text-xl leading-tight font-bold">{t('Smart Inventory Management System')}</span>
          </div>
          <CardHeader className="text-center">
            <h1 className="text-2xl leading-none font-bold">{title}</h1>
            {description && <CardDescription>{description}</CardDescription>}
          </CardHeader>
          <CardContent className="space-y-4">{children}</CardContent>
          {footer && (
            <div className="flex items-center gap-3 px-6 pb-6 text-sm text-muted-foreground">
              <span className="h-px flex-1 bg-border" aria-hidden />
              <span>{footer}</span>
              <span className="h-px flex-1 bg-border" aria-hidden />
            </div>
          )}
        </Card>
      </section>
    </main>
  )
}
