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

export function ValueBar(props: ValueBarProps): ReactElement {
  const { ariaLabel, valueText, fillFrom = 'start', fillClassName, children, className } = props
  const { value, min, max, step, orientation = 'horizontal', disabled = false } = props
  const gesture = useBarGesture(props)
  const { shown } = gesture
  const upright = orientation === 'vertical'
  const fraction = shown === null ? 0 : Math.min(1, Math.max(0, (shown - min) / (max - min)))
  const filled = `${(fillFrom === 'start' ? fraction : 1 - fraction) * 100}%`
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
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={ariaLabel}
      aria-orientation={orientation}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={shown ?? min}
      aria-valuetext={shown === null ? '—' : valueText(shown)}
      aria-disabled={disabled || undefined}
      data-served={value ?? undefined}
      onKeyDown={onKeyDown}
      onKeyUp={gesture.commit}
      onBlur={gesture.commit}
      className={cn(
        'relative touch-pan-y select-none overflow-hidden rounded-xl bg-surface-hover',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
        disabled ? 'cursor-default opacity-50' : 'cursor-pointer',
        upright ? 'h-full min-h-11 w-full' : 'h-11 w-full',
        className,
      )}
    >
      {shown !== null && (
        <span
          aria-hidden
          data-fill
          // ui-check-ok: the length of a value, not spacing
          style={upright ? { height: filled } : { width: filled }}
          className={cn(
            'absolute rounded-xl',
            upright ? 'inset-x-0' : 'inset-y-0',
            upright
              ? fillFrom === 'start'
                ? 'bottom-0'
                : 'top-0'
              : fillFrom === 'start'
                ? 'left-0'
                : 'right-0',
            fillClassName ?? 'bg-primary-fill',
          )}
        />
      )}
      {children?.(shown)}
    </div>
  )
}
