import {
  forwardRef,
  type ForwardRefExoticComponent,
  type HTMLAttributes,
  type ReactNode,
  type RefAttributes,
} from 'react'
import { cn } from '../lib/cn'

export type ProgressTone = 'primary' | 'success' | 'warning' | 'danger'

const TONE_FILL: Readonly<Record<ProgressTone, string>> = {
  primary: 'bg-primary',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
}

export interface ProgressProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  /** 0..100, clamped. `null` (or omitted) is indeterminate: the amount is not known. */
  readonly value?: number | null
  /** Text above the bar. */
  readonly label?: ReactNode
  /** Show the rounded percentage next to the label (determinate only). */
  readonly showValue?: boolean
  readonly tone?: ProgressTone
}

/** A bar for work whose amount done is known (`value`) or not (`null`). */
export const Progress: ForwardRefExoticComponent<ProgressProps & RefAttributes<HTMLDivElement>> =
  forwardRef<HTMLDivElement, ProgressProps>(
    ({ value = null, label, showValue = false, tone = 'primary', className, ...props }, ref) => {
      const pct =
        value !== null && Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : null
      return (
        <div ref={ref} className={cn('w-full min-w-0', className)} {...props}>
          {label !== undefined || (showValue && pct !== null) ? (
            <div className="mb-1 flex items-baseline justify-between gap-2 text-xs text-foreground-muted">
              <span className="min-w-0 truncate">{label}</span>
              {showValue && pct !== null ? (
                <span className="shrink-0 tabular-nums">{Math.round(pct)}%</span>
              ) : null}
            </div>
          ) : null}
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct === null ? undefined : Math.round(pct)}
            aria-label={typeof label === 'string' ? label : undefined}
            className="h-2 w-full overflow-hidden rounded-full bg-surface-hover"
          >
            <div
              data-testid="progress-fill"
              className={cn(
                'h-full rounded-full transition-[width] duration-300',
                TONE_FILL[tone],
                pct === null && 'w-full animate-pulse',
              )}
              // ui-check-ok: computed fill width (percentage)
              style={pct === null ? undefined : { width: `${pct}%` }}
            />
          </div>
        </div>
      )
    },
  )

Progress.displayName = 'Progress'
