import type { ReactNode } from 'react'

/**
 * A page's heading: an eyebrow, the title and the page's actions on the title's line. Pages carry
 * no explanatory blurb; `description` is only for text that belongs to the thing shown, such as a
 * server's own description.
 */
export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string
  title: string
  description?: string
  actions?: ReactNode
}) {
  return (
    <div>
      {eyebrow && <p className="mb-2 text-xs font-semibold uppercase tracking-[0.2em] text-accent">{eyebrow}</p>}
      <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
        <h1 className="min-w-0 break-words text-2xl font-semibold tracking-tight">{title}</h1>
        {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
      </div>
      {description && <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">{description}</p>}
    </div>
  )
}
