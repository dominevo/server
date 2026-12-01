/**
 * A local way into the ONE `ToastContainer`: the server's `toast.onToast`
 * subscription is not the only thing that has something to say. A page that
 * just finished an operation calls `pushToast` and the same container shows it.
 * The library is shared with every addon page, so the bus is too.
 */
import type { ToastSeverity } from '../primitives/toast'

export interface LocalToast {
  readonly title: string
  readonly message: string
  readonly severity: ToastSeverity
  /** ms before it goes away; `0` or less keeps it until dismissed. Default 5000. */
  readonly duration?: number
}

type Listener = (toast: LocalToast) => void

const listeners = new Set<Listener>()

/** Show a toast in the shared container. A no-op while none is mounted. */
export function pushToast(toast: LocalToast): void {
  for (const listener of listeners) listener(toast)
}

/** The container's side: returns the unsubscribe. */
export function subscribeToasts(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
