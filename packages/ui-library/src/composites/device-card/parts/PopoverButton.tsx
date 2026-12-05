import type { ReactElement, ReactNode } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '../../../primitives/popover'
import type { CardGlyph } from '../icons'
import { useCardGating } from '../shell/gating'
import { cardButtonClass, type CardButtonTone } from './CardButton'
import { CardIcon } from './CardIcon'

export interface PopoverButtonProps {
  readonly glyph?: CardGlyph
  readonly label: ReactNode
  readonly ariaLabel: string
  readonly tone?: CardButtonTone
  readonly disabled?: boolean
  /** Which edge of the button the panel lines up with (default: start). */
  readonly align?: 'start' | 'end'
  readonly testId?: string
  /** Added to the trigger (a side column passes its compact size). */
  readonly buttonClassName?: string
  readonly children: ReactNode
}

/**
 * A card button that opens a small panel anchored to it (a colour palette, an
 * axis' sweep). The panel is the library's `Popover`: a fixed portal that stays
 * inside the viewport (above the trigger when there is no room below) and is
 * never clipped by the card or its dialog, and a bottom sheet on a phone. One
 * outside press or Escape closes it. The trigger obeys the shell's gating like
 * any card button: a blocked card cannot open a panel whose content actuates.
 */
export function PopoverButton({
  glyph,
  label,
  ariaLabel,
  tone = 'default',
  disabled,
  align = 'start',
  testId,
  buttonClassName,
  children,
}: PopoverButtonProps): ReactElement {
  const gating = useCardGating()
  return (
    <Popover className="block">
      <PopoverTrigger
        aria-label={ariaLabel}
        disabled={disabled === true || gating.blocked}
        title={gating.blocked ? (gating.reason ?? undefined) : undefined}
        data-testid={testId}
        className={cardButtonClass(tone, gating.blocked, buttonClassName)}
      >
        {glyph === undefined ? null : <CardIcon glyph={glyph} />}
        {label}
        <CardIcon glyph="menu" className="h-3 w-3" />
      </PopoverTrigger>
      <PopoverContent
        align={align}
        aria-label={ariaLabel}
        className="min-w-44 max-w-[calc(100vw-1rem)]"
      >
        <div
          role="group"
          aria-label={ariaLabel}
          data-testid={testId === undefined ? undefined : `${testId}-pop`}
          className="flex flex-col gap-2 text-sm text-foreground"
        >
          {children}
        </div>
      </PopoverContent>
    </Popover>
  )
}
