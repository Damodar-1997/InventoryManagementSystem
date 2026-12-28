import { isLanguage, languages } from '@ims/shared'
import { Languages } from 'lucide-react'
import { Select } from '@/components/ui/form'
import { useAuth } from '@/lib/auth'
import { useLanguage, useSetLanguage, useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

/** Choose English, Telugu or Hindi. Each language is shown in its own script, so people find theirs. */
export function LanguagePicker({ className }: { className?: string }) {
  const t = useT()
  const language = useLanguage()
  const { status } = useAuth()
  const setLanguage = useSetLanguage(status === 'signedIn')
  return (
    <label className={cn('flex items-center gap-1.5 text-sm text-muted-foreground', className)}>
      <Languages className="size-4 shrink-0" aria-hidden />
      <span className="sr-only">{t('Language')}</span>
      <Select
        aria-label={t('Language')}
        value={language}
        onChange={(event) => {
          if (isLanguage(event.target.value)) setLanguage(event.target.value)
        }}
        className="h-8 w-auto py-0"
      >
        {languages.map((l) => (
          <option key={l.code} value={l.code}>
            {l.code === 'en' ? l.name : `${l.name} (${l.english})`}
          </option>
        ))}
      </Select>
    </label>
  )
}
