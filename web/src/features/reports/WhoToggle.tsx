import type { ReportWho } from '@ims/shared'
import { UserRound, Users } from 'lucide-react'
import { cn } from '@/lib/utils'

const choices: { key: ReportWho; label: string; icon: typeof Users }[] = [
  { key: 'all', label: 'Everyone', icon: Users },
  { key: 'mine', label: 'Only mine', icon: UserRound },
]

/**
 * Whose sales a report or the dashboard counts: everybody's (overall) or only the bills the user made (individual).
 * Shown only to users who may see everyone; the server decides in the end.
 */
export function WhoToggle({ value, onChange }: { value: ReportWho; onChange: (who: ReportWho) => void }) {
  return (
    <div role="radiogroup" aria-label="Whose sales" className="flex rounded-md border border-border bg-card p-0.5">
      {choices.map((choice) => (
        <button
          key={choice.key}
          type="button"
          role="radio"
          aria-checked={value === choice.key}
          onClick={() => onChange(choice.key)}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-sm px-2.5 py-1 text-xs font-medium transition-colors',
            value === choice.key ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          <choice.icon className="size-3.5" aria-hidden />
          {choice.label}
        </button>
      ))}
    </div>
  )
}

/** For users who may see only their own sales. */
export function OnlyMineNote() {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">
      <UserRound className="size-3.5" aria-hidden /> Your own sales only
    </span>
  )
}
