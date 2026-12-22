import { GripVertical } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '../../lib/cn'
import type { ReorderId, ReorderList } from './use-reorder-list'

export interface ReorderHandleProps<Id extends ReorderId> {
  readonly list: ReorderList<Id>
  readonly id: Id
  /** What the row is called, in the screen reader's announcements. */
  readonly name: string
  readonly className?: string
}

/**
 * The grip of a row that can be ordered by hand. It sets `touch-action: none` on itself only,
 * so a finger dragging the handle moves the row and a finger anywhere else scrolls the page.
 */
export function ReorderHandle<Id extends ReorderId>({
  list,
  id,
  name,
  className,
}: ReorderHandleProps<Id>): ReactNode {
  const binding = list.bind(id, name)
  return (
    // ui-check-ok: a drag handle owns pointer capture, touch-action and its own key handling, which Button does not pass through
    <button
      type="button"
      ref={binding.ref}
      aria-label={list.labels.handle(name)}
      aria-pressed={binding.picked}
      title={list.labels.hint}
      disabled={list.disabled}
      data-testid={`reorder-handle-${String(id)}`}
      className={cn(
        'inline-flex h-7 w-7 shrink-0 touch-none select-none items-center justify-center rounded-md text-foreground-subtle transition-colors',
        'hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
        'cursor-grab disabled:pointer-events-none disabled:opacity-50',
        binding.picked && 'cursor-grabbing bg-surface-hover text-foreground',
        className,
      )}
      onPointerDown={binding.onPointerDown}
      onPointerMove={binding.onPointerMove}
      onPointerUp={binding.onPointerUp}
      onPointerCancel={binding.onPointerCancel}
      onKeyDown={binding.onKeyDown}
      onKeyUp={binding.onKeyUp}
      onBlur={binding.onBlur}
      onClick={(e) => e.stopPropagation()}
    >
      <GripVertical className="h-4 w-4" aria-hidden />
    </button>
  )
}
