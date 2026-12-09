import { type JSX, type ReactNode, useEffect, useRef, useState } from 'react'
import { Info } from 'lucide-react'
import { useUiText } from '../contexts/ui-text'
import { cn } from '../lib/cn'
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip'

export interface InfoHintProps {
  /** The explanation. Prose that tells what an item does, never a fault the operator must see. */
  readonly children: ReactNode
  /** Accessible name of the icon; absent = "More information". */
  readonly label?: string
  /** Which edge of the icon the tooltip hangs from; `end` for an icon at the right edge. */
  readonly align?: 'start' | 'end'
  /** Where the tooltip opens; `top` inside a scrolling table, whose wrapper would clip a box below its last row. */
  readonly side?: 'top' | 'bottom'
  readonly className?: string
  readonly testId?: string
}

/**
 * An info icon whose tooltip carries an explanatory sentence, so the sentence does not
 * take layout space beside its label or row. Hover and keyboard focus open it; a tap
 * toggles it and a tap outside (or Escape) closes it.
 * A warning or an error is NOT a hint: it stays visible in the layout.
 */
export function InfoHint({
  children,
  label,
  align = 'start',
  side = 'bottom',
  className,
  testId,
}: InfoHintProps): JSX.Element {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLSpanElement>(null)
  // A touch emulates mouseenter and focus before the click; those must not open and then re-close it.
  const touched = useRef(false)

  useEffect(() => {
    if (!open) return
    const closeOutside = (e: Event): void => {
      if (e.target instanceof Node && rootRef.current?.contains(e.target)) return
      setOpen(false)
    }
    const closeOnEscape = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('touchstart', closeOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('touchstart', closeOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [open])

  const reveal = (): void => {
    if (!touched.current) setOpen(true)
  }

  return (
    <span ref={rootRef} className="inline-flex shrink-0 align-middle">
      <Tooltip open={open} className={cn('inline-flex', className)}>
        <TooltipTrigger className="inline-flex">
          <button
            type="button"
            aria-label={label ?? t('uiLibrary.infoHint.label', 'More information')}
            aria-expanded={open}
            data-testid={testId ?? 'info-hint'}
            onMouseEnter={reveal}
            onMouseLeave={() => {
              touched.current = false
              setOpen(false)
            }}
            onFocus={reveal}
            onBlur={() => setOpen(false)}
            onTouchStart={() => {
              touched.current = true
            }}
            onClick={() => {
              if (touched.current) {
                touched.current = false
                setOpen((was) => !was)
              } else setOpen(true)
            }}
            className="inline-flex h-4 w-4 items-center justify-center rounded-full text-foreground-subtle hover:text-foreground focus-visible:text-foreground"
          >
            <Info className="h-3.5 w-3.5" aria-hidden />
          </button>
        </TooltipTrigger>
        <TooltipContent
          className={cn(
            'mb-0 mt-0 w-60 max-w-[70vw] translate-x-0 whitespace-normal text-left sm:w-72',
            side === 'top' ? 'bottom-full top-auto mb-2' : 'top-full bottom-auto mt-2',
            align === 'end' ? 'right-0 left-auto' : 'left-0',
          )}
        >
          {children}
        </TooltipContent>
      </Tooltip>
    </span>
  )
}
