/** One thing the catalogue offers: pressed to add it, or dragged onto the page by its grip. */
import { Button, cn } from '@dominevo/ui-library'
import { ChevronRight, GripVertical, type LucideIcon } from 'lucide-react'
import type { PointerEvent, ReactNode } from 'react'
import { IconTile } from '../widgets/TileFrame'

export const RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary'

export interface CatalogueRowProps {
  readonly icon: LucideIcon
  readonly title: string
  readonly subtitle: string | undefined
  /** How large it is, in a word. */
  readonly size?: string
  readonly onPress: () => void
  /** The row can be dragged onto the page by its grip. */
  readonly onGrab?: ((event: PointerEvent<HTMLElement>) => void) | undefined
}

export function CatalogueRow(props: CatalogueRowProps): ReactNode {
  const { icon, title, subtitle, size, onPress, onGrab } = props
  return (
    <li className="flex items-center border-b border-border last:border-b-0">
      <Button
        type="button"
        variant="unstyled"
        onClick={onPress}
        // A mouse has nothing to scroll here, so the whole row is its grip.
        onPointerDown={(event) => event.pointerType === 'mouse' && onGrab?.(event)}
        className={cn(
          'flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg py-2.5 text-left',
          RING,
        )}
      >
        <IconTile icon={icon} />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-foreground">{title}</span>
          {subtitle !== undefined && (
            <span className="mt-0.5 block text-xs text-foreground-muted">{subtitle}</span>
          )}
        </span>
        {size !== undefined && (
          <span className="shrink-0 text-xs text-foreground-muted">{size}</span>
        )}
        {!onGrab && <ChevronRight className="size-4 shrink-0 text-foreground-subtle" aria-hidden />}
      </Button>
      {onGrab && (
        <span
          aria-hidden
          data-offer-grip=""
          onPointerDown={onGrab}
          className="grid h-10 w-7 shrink-0 cursor-grab touch-none place-items-center text-foreground-subtle"
        >
          <GripVertical className="size-4" />
        </span>
      )}
    </li>
  )
}
