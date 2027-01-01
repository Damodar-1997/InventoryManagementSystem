import { Check } from 'lucide-react'
import type { CSSProperties } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { setUiStyle, uiStyles, useUiStyle, type UiStyleId } from '@/lib/theme'
import { cn } from '@/lib/utils'

/** How each style's small drawing looks: the page, and a card on it (in the current theme's colours). */
const pictures: Record<UiStyleId, { page: CSSProperties; card: CSSProperties }> = {
  flat: {
    page: { background: 'var(--background)' },
    card: { background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 4 },
  },
  soft: {
    page: { background: 'var(--background)' },
    card: { background: 'var(--background)', borderRadius: 8, boxShadow: '3px 3px 6px rgba(0,0,0,0.18), -3px -3px 6px rgba(255,255,255,0.9)' },
  },
  glass: {
    page: { background: 'linear-gradient(160deg, color-mix(in srgb, var(--primary) 30%, var(--background)), color-mix(in srgb, #ec4899 22%, var(--background)))' },
    card: { background: 'rgba(255,255,255,0.55)', border: '1px solid rgba(255,255,255,0.8)', borderRadius: 8 },
  },
  liquid: {
    page: {
      background:
        'radial-gradient(circle at 15% 15%, color-mix(in srgb, var(--primary) 45%, transparent), transparent 55%), radial-gradient(circle at 90% 80%, rgba(245,158,11,0.4), transparent 50%), var(--background)',
    },
    card: { background: 'rgba(255,255,255,0.4)', border: '1px solid rgba(255,255,255,0.9)', borderRadius: 10, boxShadow: 'inset 0 1px 0 #fff, 0 4px 10px rgba(30,41,59,0.12)' },
  },
  bento: {
    page: { background: 'var(--muted)' },
    card: { background: 'var(--card)', borderRadius: 8 },
  },
}

/**
 * My account → Style: five ways cards and boxes look, with any colour theme. The phone app has the same five (each
 * phone and each browser keeps its own choice).
 */
export function StylePicker() {
  const selected = useUiStyle()
  return (
    <Card>
      <CardHeader>
        <CardTitle>Style</CardTitle>
        <CardDescription>How cards and boxes look. Works with every colour above. Remembered on this device.</CardDescription>
      </CardHeader>
      <CardContent>
        <div role="radiogroup" aria-label="Style" className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {uiStyles.map((style) => {
            const active = selected === style.id
            const picture = pictures[style.id]
            return (
              <button
                key={style.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setUiStyle(style.id)}
                className={cn('rounded-lg border-2 p-2 text-left transition-colors hover:border-primary/60', active ? 'border-primary' : 'border-border')}
              >
                <span className="flex h-20 items-center gap-2 overflow-hidden rounded-md p-3" style={picture.page} aria-hidden>
                  <span className="flex flex-1 flex-col gap-1.5 p-2" style={picture.card}>
                    <span className="h-1.5 w-3/4 rounded-full bg-foreground/70" />
                    <span className="h-1.5 w-1/2 rounded-full bg-muted-foreground/50" />
                    <span className="h-2.5 w-8 self-end rounded bg-primary" />
                  </span>
                  {style.id === 'bento' && (
                    <span className="flex w-1/3 flex-col gap-2 self-stretch">
                      <span className="flex-1" style={picture.card} />
                      <span className="flex-1" style={picture.card} />
                    </span>
                  )}
                </span>
                <span className="mt-2 flex items-center justify-between gap-2">
                  <span className="text-sm font-medium">{style.name}</span>
                  {active && <Check className="size-4 text-primary" aria-hidden />}
                </span>
                <span className="block text-xs text-muted-foreground">{style.description}</span>
              </button>
            )
          })}
        </div>
      </CardContent>
    </Card>
  )
}
