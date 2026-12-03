import { CopyButton } from './CopyButton'
import { inputClassName } from '../ui/components/input'
import { cn } from '../lib'

/**
 * A read-only value in an input-shaped box with a copy button inside it on the right. The value
 * stays on one line and is cut with an ellipsis when it does not fit; hovering shows it whole, and
 * the button copies it whole.
 */
export function CopyField({ value, label, className, testId }: { value: string; label: string; className?: string; testId?: string }) {
  return (
    <div className={cn(inputClassName, 'items-center gap-1 pr-1', className)} role="group" aria-label={label}>
      <code className="min-w-0 flex-1 truncate font-mono text-xs text-code-foreground" title={value} data-testid={testId}>
        {value}
      </code>
      <CopyButton value={value} label={`Copy ${label.toLowerCase()}`} className="shrink-0" />
    </div>
  )
}
