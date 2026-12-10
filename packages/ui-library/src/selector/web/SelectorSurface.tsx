import { type JSX, type ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { Button } from '../../primitives/button'
import { Popover, PopoverContent, PopoverTrigger } from '../../primitives/popover'
import type { SelectorWebRole } from '../core/selector-a11y'
import type { SelectorPresentation } from '../core/selector-types'

function popupKind(role: SelectorWebRole): 'listbox' | 'menu' | 'grid' {
  return role === 'menu' || role === 'grid' ? role : 'listbox'
}

export interface SelectorSurfaceProps {
  /** Title of the sheet and accessible name of the popover. */
  readonly label: string
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly presentation: SelectorPresentation
  /** The trigger's content; the trigger button itself is the surface's. */
  readonly trigger: ReactNode
  readonly triggerClassName: string
  readonly triggerTestId?: string | undefined
  readonly triggerRole?: SelectorWebRole | undefined
  readonly popupRole: SelectorWebRole
  readonly triggerLabel?: string | undefined
  /** Tooltip of the trigger (an icon-only trigger names itself here). */
  readonly triggerTitle?: string | undefined
  readonly disabled?: boolean | undefined
  /** Classes of the wrapper around the trigger (`block w-full` to stretch it). */
  readonly wrapperClassName: string
  readonly align: 'start' | 'end'
  /** The header action (All / Clear), shown in both presentations. */
  readonly headerAction?: ReactNode
  /** Compact only: the primary button that closes a live multi selection. */
  readonly doneLabel?: string | undefined
  readonly children: ReactNode
  readonly footer?: ReactNode
}

/**
 * The one overlay of every selector: `Popover` decides sheet or popover from
 * the window size (`selectorPresentation`), this adds the title row, the header
 * action, the Done button and the footer, identical in both.
 */
export function SelectorSurface(props: SelectorSurfaceProps): JSX.Element {
  const sheet = props.presentation === 'sheet'
  const hasHeader = sheet || props.headerAction !== undefined
  return (
    <Popover open={props.open} onOpenChange={props.onOpenChange} className={props.wrapperClassName}>
      <PopoverTrigger
        disabled={props.disabled}
        data-testid={props.triggerTestId}
        {...(props.triggerRole !== undefined ? { role: props.triggerRole } : {})}
        aria-haspopup={popupKind(props.popupRole)}
        {...(props.triggerLabel !== undefined ? { 'aria-label': props.triggerLabel } : {})}
        {...(props.triggerTitle !== undefined ? { title: props.triggerTitle } : {})}
        className={props.triggerClassName}
      >
        {props.trigger}
      </PopoverTrigger>
      <PopoverContent
        align={props.align}
        aria-label={props.label}
        aria-labelledby={undefined}
        className={cn('w-72 max-w-full p-1', sheet && 'w-full')}
      >
        <div className="flex min-w-0 flex-col gap-1">
          {hasHeader && (
            <div
              className={cn('flex items-center gap-2', sheet ? 'pb-1' : 'justify-end px-1 pt-0.5')}
            >
              {sheet && (
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                  {props.label}
                </span>
              )}
              {props.headerAction}
              {sheet && props.doneLabel !== undefined && (
                <Button
                  type="button"
                  size="sm"
                  data-testid="selector-done"
                  onClick={() => props.onOpenChange(false)}
                >
                  {props.doneLabel}
                </Button>
              )}
            </div>
          )}
          {props.children}
          {props.footer !== undefined && (
            <div className="border-t border-border-subtle pt-1">{props.footer}</div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
