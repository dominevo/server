import { X, Info, AlertTriangle, AlertCircle } from 'lucide-react'
import type { ReactElement, ReactNode } from 'react'
import { Button } from './button'

export type ToastSeverity = 'info' | 'warning' | 'critical'

const SEVERITY_STYLES: Readonly<
  Record<ToastSeverity, { bg: string; border: string; icon: typeof Info }>
> = {
  info: { bg: 'bg-info/10', border: 'border-info/30', icon: Info },
  warning: { bg: 'bg-warning/10', border: 'border-warning/30', icon: AlertTriangle },
  critical: { bg: 'bg-danger/10', border: 'border-danger/30', icon: AlertCircle },
}

export interface ToastProps {
  readonly title: ReactNode
  readonly message: ReactNode
  readonly severity?: ToastSeverity
  /** Absent: no dismiss control. */
  readonly onDismiss?: () => void
  readonly dismissLabel?: string
}

/** One toast card. Placement, stacking and timing belong to `ToastContainer`. */
export function Toast({
  title,
  message,
  severity = 'info',
  onDismiss,
  dismissLabel = 'Dismiss',
}: ToastProps): ReactElement {
  const style = SEVERITY_STYLES[severity] ?? SEVERITY_STYLES.info
  const Icon = style.icon
  return (
    // Opaque `bg-surface` underneath, severity tint layered on top: the tints
    // are translucent, so on their own the page shows through the text.
    <div
      role="status"
      className="rounded-lg bg-surface shadow-lg animate-in slide-in-from-right-5 fade-in duration-200"
    >
      <div
        className={`flex items-start gap-3 px-4 py-3 rounded-lg border ${style.border} ${style.bg}`}
      >
        <Icon className="h-4 w-4 shrink-0 mt-0.5 text-foreground-subtle" />
        <div className="flex-1 min-w-0">
          <div className="text-xs font-semibold text-foreground">{title}</div>
          <div className="text-caption text-foreground-subtle mt-0.5">{message}</div>
        </div>
        {onDismiss ? (
          <Button
            variant="unstyled"
            type="button"
            aria-label={dismissLabel}
            onClick={onDismiss}
            className="shrink-0 p-0.5 rounded hover:bg-surface-hover transition-colors"
          >
            <X className="h-3.5 w-3.5 text-foreground-subtle" />
          </Button>
        ) : null}
      </div>
    </div>
  )
}
