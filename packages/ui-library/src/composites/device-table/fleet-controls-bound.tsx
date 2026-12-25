/**
 * One bound for every row of the controls column: a control that is wider than
 * the bound folds inside its own cell, so it never takes width from the names
 * of the other rows. What a row folds is marked by the control itself
 * (`data-row-fold`); this file only decides WHEN, and keeps the whole control
 * one click away.
 */
import { MoreHorizontal } from 'lucide-react'
import { type JSX, type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { cn } from '../../lib/cn'
import { Popover, PopoverContent, PopoverTrigger } from '../../primitives/popover'
import { CONTROLS_CELL_MAX_CLASS, ROW_FOLD_CLASS } from './fleet-columns'

interface FoldRefs {
  readonly boundRef: RefObject<HTMLSpanElement | null>
  readonly contentRef: RefObject<HTMLSpanElement | null>
  readonly folded: boolean
}

/**
 * Folds when the content's natural width passes the cell's bound. The natural
 * width is only measurable unfolded, so it is kept: the row unfolds again when
 * the bound (a wider window) reaches it, never on its own shrunken content.
 */
function useFoldPastBound(enabled: boolean): FoldRefs {
  const boundRef = useRef<HTMLSpanElement | null>(null)
  const contentRef = useRef<HTMLSpanElement | null>(null)
  const naturalWidth = useRef(0)
  const [folded, setFolded] = useState(false)

  useLayoutEffect(() => {
    const outer = boundRef.current
    const content = contentRef.current
    if (!enabled || outer === null || content === null) return
    const measure = (): void => {
      const bound = Number.parseFloat(getComputedStyle(outer).maxWidth)
      if (Number.isNaN(bound)) return
      if (!folded) naturalWidth.current = content.offsetWidth
      setFolded(naturalWidth.current > bound)
    }
    measure()
    // Absent in jsdom and in old browsers: the window's own resize still measures.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(content)
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [enabled, folded])

  return { boundRef, contentRef, folded: enabled && folded }
}

export interface FleetControlsBoundProps {
  /** A phone row is always folded: its sheet carries the whole control. */
  readonly phone: boolean
  /** The device's own controls; this is the part that folds. */
  readonly controls: ReactNode
  /** The whole control again, for the "more controls" surface of a folded row. */
  readonly allControls: ReactNode
  /** Quick actions and status, never folded. */
  readonly children: ReactNode
}

export function FleetControlsBound({
  phone,
  controls,
  allControls,
  children,
}: FleetControlsBoundProps): JSX.Element {
  const { boundRef, contentRef, folded: pastBound } = useFoldPastBound(!phone)
  const folded = phone || pastBound
  return (
    <span
      ref={boundRef}
      data-controls-cell=""
      data-folded={folded}
      className={cn('ml-auto flex w-max justify-end', CONTROLS_CELL_MAX_CLASS)}
    >
      <span
        ref={contentRef}
        className={cn(
          'inline-flex flex-nowrap items-center justify-end gap-1.5',
          folded ? 'min-w-0 max-w-full' : 'w-max shrink-0',
        )}
      >
        <span
          className={cn(
            'inline-flex items-center gap-1.5',
            folded && cn('-m-0.5 min-w-0 overflow-x-clip p-0.5', ROW_FOLD_CLASS),
          )}
        >
          {controls}
        </span>
        {pastBound && <MoreControls>{allControls}</MoreControls>}
        <span className="inline-flex shrink-0 items-center gap-1.5">{children}</span>
      </span>
    </span>
  )
}

/** The whole control of a folded row. Its clicks never reach the row under it. */
function MoreControls({ children }: { readonly children: ReactNode }): JSX.Element {
  const t = useUiText()
  const label = t('uiLibrary.deviceFleetTable.moreControls', 'More controls')
  return (
    <span className="inline-flex shrink-0" onClick={(e) => e.stopPropagation()}>
      <Popover className="inline-flex">
        <PopoverTrigger
          aria-label={label}
          title={label}
          className="inline-flex h-5 w-5 items-center justify-center rounded text-foreground-subtle transition-colors hover:bg-surface-hover hover:text-foreground"
        >
          <MoreHorizontal className="h-3.5 w-3.5" aria-hidden />
        </PopoverTrigger>
        <PopoverContent align="end" sheetTitle={label}>
          <span className="flex flex-wrap items-center gap-2">{children}</span>
        </PopoverContent>
      </Popover>
    </span>
  )
}
