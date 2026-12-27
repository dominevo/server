/**
 * ValueBar — a value as a filled bar large enough for a finger, on a surface that scrolls.
 *
 * `CommandSlider` is a native range: a page scroll that starts on it moves its value, and the browser
 * then cancels the touch, which commits it. Here the first movement decides (`useBarGesture`).
 * The value goes out once, on release; it stays shown until the served one answers, and goes back
 * when the command did not run.
 */
import type { KeyboardEvent, ReactElement, ReactNode } from 'react'
import { type BarGestureOptions, useBarGesture } from '../hooks/use-bar-gesture'
import { cn } from '../lib/cn'

export interface ValueBarProps extends BarGestureOptions {
  readonly ariaLabel: string
  /** The value in words, with its unit; also what a screen reader says. */
  readonly valueText: (value: number) => string
  /** Where the fill starts: `end` = from the top (a blind that comes down) or from the right. */
  readonly fillFrom?: 'start' | 'end'
  /** The fill, as a background token class of the tone. */
  readonly fillClassName?: string
  /** Only shown: there is nothing to drag, and a press on it belongs to what holds the bar. */
  readonly readOnly?: boolean
  /** A mark at the moving edge of the fill, in the text colour of `fillClassName`. */
  readonly handle?: boolean
  /** Drawn over the bar with the value it shows; `null` = not reported. */
  readonly children?: (shown: number | null) => ReactNode
  readonly className?: string
}

const KEY_STEPS: Readonly<Record<string, number>> = {
  ArrowUp: 1,
  ArrowRight: 1,
  ArrowDown: -1,
  ArrowLeft: -1,
  PageUp: 10,
  PageDown: -10,
}

interface FillProps {
  readonly upright: boolean
  readonly fromEnd: boolean
  readonly handle: boolean
  /** Of the length, 0 to 1. */
  readonly fraction: number
  readonly className: string
}

function Fill({ upright, fromEnd, handle, fraction, className }: FillProps): ReactElement {
  const length = `${fraction * 100}%`
  const side = upright ? (fromEnd ? 'top-0' : 'bottom-0') : fromEnd ? 'right-0' : 'left-0'
  const edge = upright
    ? cn('inset-x-0 mx-auto h-1 w-8.5', fromEnd ? 'bottom-1.75' : 'top-1.75')
    : cn('inset-y-0 my-auto h-6 w-1', fromEnd ? 'left-1.75' : 'right-1.75')
  return (
    <span
      aria-hidden
      data-fill
      // ui-check-ok: the length of a value, not spacing
      style={upright ? { height: length } : { width: length }}
      className={cn(
        'absolute overflow-hidden rounded-xl',
        upright ? 'inset-x-0' : 'inset-y-0',
        side,
        className,
      )}
    >
      {handle && <span className={cn('absolute rounded-full bg-current opacity-75', edge)} />}
    </span>
  )
}

interface SegmentsProps {
  readonly count: number
  readonly upright: boolean
  readonly fraction: number
  readonly className: string
}

function Segments({ count, upright, fraction, className }: SegmentsProps): ReactElement {
  const lit = Math.round(fraction * count)
  return (
    <span
      aria-hidden
      className={cn('absolute inset-0 flex gap-1.5', upright ? 'flex-col-reverse' : 'flex-row')}
    >
      {Array.from({ length: count }, (_, at) => (
        <span
          key={at}
          data-segment={at < lit ? 'lit' : 'off'}
          className={cn('flex-1 rounded-xl', at < lit ? className : 'bg-surface-hover')}
        />
      ))}
    </span>
  )
}

export function ValueBar(props: ValueBarProps): ReactElement {
  const { ariaLabel, valueText, fillFrom = 'start', children, className, segments } = props
  const { fillClassName = 'bg-primary-fill text-primary-on', handle = false } = props
  const { value, min, max, step, orientation = 'horizontal', readOnly = false } = props
  const disabled = props.disabled === true || readOnly
  const gesture = useBarGesture({ ...props, disabled })
  const { shown } = gesture
  const upright = orientation === 'vertical'
  const at = shown === null ? 0 : Math.min(1, Math.max(0, (shown - min) / (max - min)))
  const fraction = fillFrom === 'start' ? at : 1 - at
  const onKeyDown = (event: KeyboardEvent): void => {
    if (disabled) return
    if (event.key === 'Escape') return gesture.reset()
    const from = shown ?? min
    const by = KEY_STEPS[event.key]
    const next =
      event.key === 'Home'
        ? min
        : event.key === 'End'
          ? max
          : by === undefined
            ? null
            : from + by * step
    if (next === null) return
    event.preventDefault()
    gesture.move(next)
  }
  return (
    <div
      {...gesture.handlers}
      role={readOnly ? 'meter' : 'slider'}
      tabIndex={readOnly ? undefined : disabled ? -1 : 0}
      aria-label={ariaLabel}
      aria-orientation={readOnly ? undefined : orientation}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={shown ?? min}
      aria-valuetext={shown === null ? '—' : valueText(shown)}
      aria-disabled={(disabled && !readOnly) || undefined}
      data-served={value ?? undefined}
      onKeyDown={onKeyDown}
      onKeyUp={gesture.commit}
      onBlur={gesture.commit}
      className={cn(
        'relative touch-pan-y select-none overflow-hidden rounded-xl',
        segments === undefined && 'bg-surface-hover',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
        !readOnly && (disabled ? 'cursor-default opacity-50' : 'cursor-pointer'),
        upright ? 'h-full min-h-11 w-full' : 'h-11 w-full',
        className,
      )}
    >
      {segments !== undefined ? (
        <Segments count={segments} upright={upright} fraction={at} className={fillClassName} />
      ) : (
        shown !== null && (
          <Fill
            upright={upright}
            fromEnd={fillFrom === 'end'}
            handle={handle}
            fraction={fraction}
            className={fillClassName}
          />
        )
      )}
      {children?.(shown)}
    </div>
  )
}
