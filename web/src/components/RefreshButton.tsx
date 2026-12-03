import { RotateCw } from 'lucide-react'
import { Button } from '../ui/components/button'
import { cn } from '../lib'

/** An icon-only refresh button for a page header; the icon spins while `busy`. */
export function RefreshButton({ onClick, busy = false }: { onClick: () => void; busy?: boolean }) {
  return (
    <Button variant="secondary" size="icon" className="size-10" onClick={onClick} disabled={busy} aria-label="Refresh" title="Refresh">
      <RotateCw className={cn(busy && 'animate-spin')} />
    </Button>
  )
}
