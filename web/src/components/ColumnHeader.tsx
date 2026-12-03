import type { ReactNode } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, Check, ListFilter } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '../ui/components/dropdown-menu'
import { cn } from '../lib'

export type SortDir = 'asc' | 'desc'

/** A list's sort: which column, which way. No column means the server's order. */
export type Sort<K extends string> = { key?: K; dir: SortDir }

/** Clicking a column cycles ascending → descending → unsorted. */
export function nextSort<K extends string>(cur: Sort<K>, key: K): Sort<K> {
  if (cur.key !== key) return { key, dir: 'asc' }
  return cur.dir === 'asc' ? { key, dir: 'desc' } : { dir: 'asc' }
}

/**
 * A list column's header: the label sorts the column when clicked, and a filter button beside it
 * opens the column's filter. The filter icon takes the accent colour while the filter is active, so
 * a narrowed list is never a surprise.
 */
export function ColumnHeader({
  label,
  sortDir,
  onSort,
  filterActive = false,
  onClearFilter,
  filter,
  className,
}: {
  label: string
  /** The direction this column is sorted in, or undefined when the list is not sorted by it. */
  sortDir?: SortDir
  onSort?: () => void
  filterActive?: boolean
  onClearFilter?: () => void
  /** The filter's menu body, usually FilterOption items. */
  filter?: ReactNode
  className?: string
}) {
  const SortIcon = sortDir === 'asc' ? ArrowUp : sortDir === 'desc' ? ArrowDown : ArrowUpDown
  return (
    <div className={cn('flex min-w-0 items-center gap-1', className)}>
      {onSort ? (
        <button
          type="button"
          onClick={onSort}
          aria-label={`Sort by ${label}${sortDir ? `, sorted ${sortDir === 'asc' ? 'ascending' : 'descending'}` : ''}`}
          className={cn(
            'group inline-flex min-w-0 cursor-pointer items-center gap-1 rounded-md py-0.5 uppercase tracking-[0.16em] transition-colors hover:text-foreground',
            sortDir && 'text-foreground',
          )}
        >
          <span className="truncate">{label}</span>
          <SortIcon className={cn('size-3 shrink-0', sortDir ? 'text-accent' : 'opacity-40 group-hover:opacity-100')} />
        </button>
      ) : (
        <span className="truncate">{label}</span>
      )}
      {filter && (
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={`Filter ${label}${filterActive ? ' (active)' : ''}`}
            title={`Filter ${label.toLowerCase()}`}
            className={cn(
              'grid size-5 shrink-0 cursor-pointer place-items-center rounded-md transition-colors hover:bg-elevated hover:text-foreground',
              filterActive ? 'bg-accent/10 text-accent' : 'opacity-60 hover:opacity-100',
            )}
          >
            <ListFilter className="size-3" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="normal-case tracking-normal">
            <DropdownMenuLabel className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Filter {label}</DropdownMenuLabel>
            {filter}
            {filterActive && onClearFilter && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={onClearFilter}>Clear filter</DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}

/** A filter choice with a check mark. The menu stays open, so several can be picked in a row. */
export function FilterOption({ checked, onToggle, children }: { checked: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <DropdownMenuItem
      role="menuitemcheckbox"
      aria-checked={checked}
      onSelect={(e) => {
        e.preventDefault()
        onToggle()
      }}
    >
      <Check className={cn(!checked && 'invisible')} />
      {children}
    </DropdownMenuItem>
  )
}
