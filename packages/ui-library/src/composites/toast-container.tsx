import { useState, useEffect, useCallback, type ReactElement } from 'react'
import type { Toast as ServerToast } from '@dominevo/types'
import { useToastOnToast } from '../generated/system-hooks'
import { Toast } from '../primitives/toast'
import { pushToast, subscribeToasts, type LocalToast } from '../lib/toast-bus'

interface ToastItem extends LocalToast {
  readonly id: string
}

const DEFAULT_DURATION_MS = 5000

/** The subscription's payload is untyped on the wire: accept only a well-formed toast. */
function isServerToast(value: unknown): value is ServerToast {
  if (typeof value !== 'object' || value === null) return false
  if (!('title' in value && 'message' in value && 'severity' in value)) return false
  return (
    typeof value.title === 'string' &&
    typeof value.message === 'string' &&
    (value.severity === 'info' || value.severity === 'warning' || value.severity === 'critical')
  )
}

function TimedToast({
  toast,
  onDismiss,
}: {
  readonly toast: ToastItem
  readonly onDismiss: (id: string) => void
}) {
  useEffect(() => {
    const duration = toast.duration ?? DEFAULT_DURATION_MS
    if (duration <= 0) return undefined
    const timer = setTimeout(() => onDismiss(toast.id), duration)
    return () => clearTimeout(timer)
  }, [toast.id, toast.duration, onDismiss])
  return (
    <Toast
      title={toast.title}
      message={toast.message}
      severity={toast.severity}
      onDismiss={() => onDismiss(toast.id)}
    />
  )
}

/**
 * Mount ONCE at the app root. Shows the server's `toast.onToast` stream and
 * everything sent through `useToast().push` / `pushToast`, bottom-right.
 */
export function ToastContainer(): ReactElement | null {
  const [toasts, setToasts] = useState<readonly ToastItem[]>([])

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }, [])

  const add = useCallback((toast: LocalToast) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    setToasts((prev) => [...prev, { ...toast, id }])
  }, [])

  useToastOnToast(undefined, {
    onData: (value: unknown) => {
      if (isServerToast(value)) add(value)
    },
  })

  useEffect(() => subscribeToasts(add), [add])

  if (toasts.length === 0) return null

  return (
    // `position: fixed` resolves against the viewport, bypassing the
    // `env(safe-area-inset-*)` padding AppLayout applies to the app shell.
    // Under `viewport-fit=cover` that puts a plain `bottom-4`/`right-4`
    // under the iOS home indicator (and under the notch in landscape).
    // Both offsets collapse to `1rem` when the insets are 0.
    <div className="fixed bottom-[calc(env(safe-area-inset-bottom)+1rem)] right-[calc(env(safe-area-inset-right)+1rem)] z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none">
      {toasts.map((toast) => (
        <div key={toast.id} className="pointer-events-auto">
          <TimedToast toast={toast} onDismiss={dismiss} />
        </div>
      ))}
    </div>
  )
}

/** The way into the container from a component: `const { push } = useToast()`. */
export function useToast(): { readonly push: (toast: LocalToast) => void } {
  return { push: pushToast }
}

export { pushToast, subscribeToasts, type LocalToast }
