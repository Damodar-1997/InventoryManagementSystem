import { Check, ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { setTheme, themes, useTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'

type Theme = (typeof themes)[number]

/**
 * My account → Appearance: colour themes, each shown as a small preview of the app. The main three are always
 * shown; the others sit under "More options", closed unless one of them is the current theme.
 */
export function ThemePicker() {
  const selected = useTheme()
  const main = themes.filter((theme) => !theme.more)
  const more = themes.filter((theme) => theme.more)
  const [open, setOpen] = useState(() => more.some((theme) => theme.id === selected))

  return (
    <Card>
      <CardHeader>
        <CardTitle>Appearance</CardTitle>
        <CardDescription>Choose the colours you like. Remembered on this device.</CardDescription>
      </CardHeader>
      <CardContent>
        <div role="radiogroup" aria-label="Theme" className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            {main.map((theme) => (
              <ThemeOption key={theme.id} theme={theme} active={selected === theme.id} />
            ))}
          </div>
          <div className="rounded-lg border">
            <button
              type="button"
              aria-expanded={open}
              aria-controls="more-themes"
              onClick={() => setOpen((value) => !value)}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium hover:bg-muted"
            >
              <span>
                More options
                {!open && <span className="ml-2 text-xs font-normal text-muted-foreground">{more.map((theme) => theme.name).join(', ')}</span>}
              </span>
              <ChevronDown className={cn('size-4 shrink-0 transition-transform', open && 'rotate-180')} aria-hidden />
            </button>
            {open && (
              <div id="more-themes" className="grid gap-3 border-t p-3 sm:grid-cols-3">
                {more.map((theme) => (
                  <ThemeOption key={theme.id} theme={theme} active={selected === theme.id} />
                ))}
              </div>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

function ThemeOption({ theme, active }: { theme: Theme; active: boolean }) {
  const [background, card, primary, accent] = theme.preview
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={() => setTheme(theme.id)}
      className={cn('rounded-lg border-2 p-2 text-left transition-colors hover:border-primary/60', active ? 'border-primary' : 'border-border')}
    >
      {/* A tiny drawing of the app in this theme: menu, header and a card with a button. */}
      <span className="flex h-20 overflow-hidden rounded-md border" style={{ backgroundColor: background }} aria-hidden>
        <span className="flex w-1/4 flex-col gap-1 p-1.5" style={{ backgroundColor: card }}>
          <span className="h-1.5 rounded-full" style={{ backgroundColor: primary }} />
          <span className="h-1.5 rounded-full" style={{ backgroundColor: accent }} />
          <span className="h-1.5 rounded-full" style={{ backgroundColor: accent }} />
        </span>
        <span className="flex flex-1 flex-col gap-1.5 p-2">
          <span className="h-2 w-1/2 rounded-full" style={{ backgroundColor: accent }} />
          <span className="flex flex-1 items-end rounded p-1.5" style={{ backgroundColor: card }}>
            <span className="h-2.5 w-8 rounded" style={{ backgroundColor: primary }} />
          </span>
        </span>
      </span>
      <span className="mt-2 flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{theme.name}</span>
        {active && <Check className="size-4 text-primary" aria-hidden />}
      </span>
      <span className="block text-xs text-muted-foreground">{theme.description}</span>
    </button>
  )
}
