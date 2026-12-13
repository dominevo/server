/**
 * A long operation is a progressive alert (planning#1205): one alert with a stable id,
 * `in-progress` while it runs, then `completed` (informational) or `failed` (an error the
 * bell announces). A model download is `model-download:<modelId>`, a tracked export is
 * `export:<exportId>`.
 *
 * The producer owns the operation. After a restart it re-asserts what it still runs (a
 * progress tick); what it does not is closed here, once the producers have had time to
 * speak, as an error that names the cause.
 */
import type { Alert } from '@dominevo/types'

export const MODEL_DOWNLOAD_ALERT_PREFIX = 'model-download:'
export const EXPORT_ALERT_PREFIX = 'export:'

/** Where the operator retries or inspects a model download. */
export const MODELS_PAGE_ACTION = {
  label: 'Open Model Studio',
  href: '/addon/model-studio',
} as const

/** The reason on an operation a restart cut short. */
export const INTERRUPTED_BY_RESTART = 'interrupted by a restart'

/**
 * How long after the alert centre starts its producers get to re-assert a live operation
 * before the rest is closed. A recorder re-queues its exports at its own boot, which can
 * trail the hub's by a minute or more.
 */
export const OPERATION_REASSERT_GRACE_MS = 5 * 60_000

export function exportAlertId(exportId: string): string {
  return `${EXPORT_ALERT_PREFIX}${exportId}`
}

export function modelDownloadAlertId(modelId: string): string {
  return `${MODEL_DOWNLOAD_ALERT_PREFIX}${modelId}`
}

export function isOperationAlertId(id: string): boolean {
  return id.startsWith(MODEL_DOWNLOAD_ALERT_PREFIX) || id.startsWith(EXPORT_ALERT_PREFIX)
}

/**
 * An operation alert still `in-progress` that nothing has touched since the process booted:
 * its producer did not re-assert it. Judged on a row read, and re-judged on a second read
 * before anything is written (D49).
 */
export function isInterruptedOperation(
  alert: Pick<Alert, 'id' | 'status' | 'updatedAt'>,
  bootAt: number,
): boolean {
  return isOperationAlertId(alert.id) && alert.status === 'in-progress' && alert.updatedAt < bootAt
}

/** What the closed alert tells the operator. */
export function interruptedMessage(alert: Pick<Alert, 'id' | 'metadata'>): string {
  const modelId = alert.metadata?.['modelId']
  if (alert.id.startsWith(MODEL_DOWNLOAD_ALERT_PREFIX) && typeof modelId === 'string') {
    return `Model "${modelId}" download ${INTERRUPTED_BY_RESTART}`
  }
  return `Export ${INTERRUPTED_BY_RESTART}`
}
