import type { JSX, ReactNode } from 'react'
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
  readonly className?: string
  readonly testId?: string
}

/**
 * An info icon whose tooltip carries an explanatory sentence, so the sentence does not
 * take layout space beside its label or row. Hover, keyboard focus and a tap open it.
 * A warning or an error is NOT a hint: it stays visible in the layout.
 */
export function InfoHint({
  children,
  label,
  align = 'start',
  className,
  testId,
}: InfoHintProps): JSX.Element {
  const t = useUiText()
  return (
    <Tooltip className={cn('inline-flex shrink-0 align-middle', className)}>
      <TooltipTrigger className="inline-flex">
        <button
          type="button"
          aria-label={label ?? t('uiLibrary.infoHint.label', 'More information')}
          data-testid={testId ?? 'info-hint'}
          className="inline-flex h-4 w-4 items-center justify-center rounded-full text-foreground-subtle hover:text-foreground focus-visible:text-foreground"
        >
          <Info className="h-3.5 w-3.5" aria-hidden />
        </button>
      </TooltipTrigger>
      <TooltipContent
        className={cn(
          // Below the icon: a hint on a top row would be cut off by the dialog or card edge above it.
          'top-full bottom-auto mt-2 mb-0 w-60 max-w-[70vw] translate-x-0 whitespace-normal text-left sm:w-72',
          align === 'end' ? 'right-0 left-auto' : 'left-0',
        )}
      >
        {children}
      </TooltipContent>
    </Tooltip>
  )
}
