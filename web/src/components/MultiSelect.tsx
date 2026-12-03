import { useMemo, useState } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '../ui/components/popover'
import { inputClassName } from '../ui/components/input'
import { cn } from '../lib'

export type MultiSelectOption = { value: string; label: string; detail?: string }

/**
 * A dropdown that picks several values, with a search box over a long list. The trigger reads like
 * a Select: the placeholder when nothing is picked, else the picked labels (cut to fit). The list
 * stays open while ticking, so several can be picked in a row.
 */
export function MultiSelect({
  options,
  value,
  onChange,
  placeholder,
  searchPlaceholder = 'Search',
  label,
  className,
}: {
  options: MultiSelectOption[]
  value: string[]
  onChange: (value: string[]) => void
  placeholder: string
  searchPlaceholder?: string
  /** Accessible name for the trigger and the list. */
  label: string
  className?: string
}) {
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const shown = useMemo(
    () => (q ? options.filter((o) => o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q) || o.detail?.toLowerCase().includes(q)) : options),
    [options, q],
  )
  const picked = options.filter((o) => value.includes(o.value))
  const toggle = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v])

  return (
    <Popover onOpenChange={(open) => !open && setQuery('')}>
      <PopoverTrigger aria-label={label} className={cn(inputClassName, 'cursor-pointer items-center justify-between gap-2 text-left', className)}>
        <span className={cn('min-w-0 truncate', picked.length === 0 && 'text-faint-foreground')}>
          {picked.length === 0 ? placeholder : picked.map((o) => o.label).join(', ')}
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          {picked.length > 1 && <span className="rounded-md bg-accent/10 px-1.5 font-mono text-[11px] text-accent">{picked.length}</span>}
          <ChevronDown className="size-4 text-muted-foreground" />
        </span>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-64 p-0">
        <div className="relative border-b border-border">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            className="h-10 w-full bg-transparent pl-8 pr-3 text-sm outline-none placeholder:text-faint-foreground"
          />
        </div>
        <div role="listbox" aria-label={label} aria-multiselectable className="max-h-72 overflow-y-auto p-1">
          {shown.length === 0 ? (
            <p className="px-3 py-2 text-sm text-muted-foreground">No matches</p>
          ) : (
            shown.map((o) => {
              const on = value.includes(o.value)
              return (
                <button
                  key={o.value}
                  type="button"
                  role="option"
                  aria-selected={on}
                  onClick={() => toggle(o.value)}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-left text-sm outline-none transition-colors hover:bg-elevated focus-visible:bg-elevated"
                >
                  <Check className={cn('size-4 shrink-0 text-accent', !on && 'invisible')} />
                  <span className="min-w-0 flex-1 truncate">{o.label}</span>
                  {o.detail && <span className="max-w-[45%] shrink-0 truncate font-mono text-xs text-muted-foreground">{o.detail}</span>}
                </button>
              )
            })
          )}
        </div>
        {value.length > 0 && (
          <div className="border-t border-border p-1">
            <button
              type="button"
              onClick={() => onChange([])}
              className="w-full cursor-pointer rounded-lg px-3 py-2 text-left text-sm text-muted-foreground outline-none transition-colors hover:bg-elevated hover:text-foreground focus-visible:bg-elevated"
            >
              Clear selection
            </button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
