import { type KeyboardEvent, type ReactNode, useId, useRef } from 'react'
import { cn } from '@/lib/utils'

export interface TabItem {
  value: string
  label: string
  content: ReactNode
}

export interface TabsProps {
  items: TabItem[]
  value: string
  onValueChange: (value: string) => void
  label: string
}

/** Tabs (WAI-ARIA tabs pattern): arrow keys move between tabs, only the selected tab is in the Tab order. */
export function Tabs({ items, value, onValueChange, label }: TabsProps) {
  const id = useId()
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const selected = items.find((item) => item.value === value) ?? items[0]

  const onKeyDown = (event: KeyboardEvent, index: number) => {
    const last = items.length - 1
    const next = event.key === 'ArrowRight' ? (index === last ? 0 : index + 1) : event.key === 'ArrowLeft' ? (index === 0 ? last : index - 1) : event.key === 'Home' ? 0 : event.key === 'End' ? last : -1
    if (next < 0) return
    event.preventDefault()
    onValueChange(items[next]!.value)
    refs.current[next]?.focus()
  }

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label={label} className="flex gap-1 overflow-x-auto border-b">
        {items.map((item, index) => {
          const isSelected = item.value === selected?.value
          return (
            <button
              key={item.value}
              ref={(node) => {
                refs.current[index] = node
              }}
              type="button"
              role="tab"
              id={`${id}-tab-${item.value}`}
              aria-selected={isSelected}
              aria-controls={`${id}-panel-${item.value}`}
              tabIndex={isSelected ? 0 : -1}
              onClick={() => onValueChange(item.value)}
              onKeyDown={(event) => onKeyDown(event, index)}
              className={cn(
                '-mb-px border-b-2 px-3 py-2 text-sm whitespace-nowrap text-muted-foreground hover:text-foreground',
                isSelected ? 'border-primary font-medium text-foreground' : 'border-transparent',
              )}
            >
              {item.label}
            </button>
          )
        })}
      </div>
      {selected && (
        <div role="tabpanel" id={`${id}-panel-${selected.value}`} aria-labelledby={`${id}-tab-${selected.value}`}>
          {selected.content}
        </div>
      )}
    </div>
  )
}
