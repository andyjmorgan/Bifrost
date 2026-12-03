import { Link } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { Button } from '../ui/components/button'

/**
 * The one way a page offers to add something: a "+ Add" button. The page title already says what
 * gets added, so the label stays the same everywhere; `what` names it for screen readers.
 * Give `to` to navigate (e.g. to Connect) instead of `onClick`.
 */
export function AddButton({
  what,
  onClick,
  to,
  variant = 'primary',
}: {
  what: string
  onClick?: () => void
  to?: string
  variant?: 'primary' | 'secondary'
}) {
  const body = (
    <>
      <Plus /> Add
    </>
  )
  return to ? (
    <Button variant={variant} asChild aria-label={`Add ${what}`}>
      <Link to={to}>{body}</Link>
    </Button>
  ) : (
    <Button variant={variant} onClick={onClick} aria-label={`Add ${what}`}>
      {body}
    </Button>
  )
}
