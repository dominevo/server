import { type JSX, type ReactNode, type RefObject, useEffect, useRef } from 'react'
import { BottomSheet } from './bottom-sheet'
import { Button } from './button'
import { TopLayerPortal } from './top-layer-portal'

export interface AnchoredSheetProps {
  /** The control the sheet belongs to: an enclosing modal `<dialog>` hosts the sheet. */
  readonly anchor: RefObject<Element | null>
  readonly onClose: () => void
  /** Visible title (the field's label) and accessible name of the sheet. */
  readonly title?: string | undefined
  readonly ariaLabel?: string | undefined
  /** A header action next to the title (All / Clear). */
  readonly headerAction?: ReactNode
  /** The primary button that closes a live multi selection; omit for a single choice. */
  readonly doneLabel?: string | undefined
  readonly children: ReactNode
}

/**
 * The bottom sheet every selector-shaped overlay opens on a compact window
 * (`useSelectorPresentation() === 'sheet'`): in the top layer of the trigger's
 * dialog, a scrim, the title row, Escape that closes ONLY the sheet (a dialog
 * around it stays open), and clicks that never reach the card or row the
 * control sits in.
 */
export function AnchoredSheet({
  anchor,
  onClose,
  title,
  ariaLabel,
  headerAction,
  doneLabel,
  children,
}: AnchoredSheetProps): JSX.Element {
  const surfaceRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      // Capture phase: the dialog around the sheet never sees this Escape.
      e.preventDefault()
      e.stopPropagation()
      onClose()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [onClose])
  const hasHeader = title !== undefined || headerAction !== undefined || doneLabel !== undefined
  return (
    <TopLayerPortal
      anchor={anchor}
      surfaceRef={surfaceRef}
      className="pointer-events-none fixed inset-0 h-dvh w-dvw max-w-none overflow-visible border-0 bg-transparent p-0 [&>*]:pointer-events-auto"
      // React bubbles through a portal: a click in the sheet must not reach the row it sits in.
      onClick={(e) => e.stopPropagation()}
    >
      <BottomSheet open onClose={onClose} ariaLabel={ariaLabel ?? title}>
        {hasHeader && (
          <div className="flex items-center gap-2 pb-2">
            <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
              {title}
            </span>
            {headerAction}
            {doneLabel !== undefined && (
              <Button type="button" size="sm" data-testid="selector-done" onClick={onClose}>
                {doneLabel}
              </Button>
            )}
          </div>
        )}
        {children}
      </BottomSheet>
    </TopLayerPortal>
  )
}
