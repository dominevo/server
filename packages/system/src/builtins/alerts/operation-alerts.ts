/**
 * A long operation is a progressive alert (planning#1205): one alert with a stable id,
 * `in-progress` while it runs, then `completed` (informational) or `failed` (an error the
 * bell announces). A model download is `model-download:<modelId>`, a tracked export is
 * `export:<exportId>`.
 *
 * The producer owns the operation, so only the producer can say it stopped. An alert left
 * `in-progress` is a candidate, never a verdict: the alert centre asks the producer (through
 * `ctx.api`) and closes the alert as interrupted only when the producer ANSWERED that the
 * work is not running, twice, on two passes (D49). An unreachable producer, a failed read
 * or a missing answer is "unknown", and unknown is never dead.
 */
import type { Alert } from '@dominevo/types'

export const MODEL_DOWNLOAD_ALERT_PREFIX = 'model-download:'
export const EXPORT_ALERT_PREFIX = 'export:'

export interface OperationPageAction {
  readonly label: string
  readonly href: string
}

/** Where the operator retries or inspects a model download. */
export const MODELS_PAGE_ACTION: OperationPageAction = {
  label: 'Open Model Studio',
  href: '/addon/model-studio',
}

/** The reason on an operation a restart cut short. */
export const INTERRUPTED_BY_RESTART = 'interrupted by a restart'

/**
 * How long an operation alert must have been silent (and the alert centre up) before its
 * producer is even asked: a floor so a fresh card is never judged, not a verdict.
 */
export const OPERATION_REASSERT_GRACE_MS: number = 5 * 60_000

/** What a producer says about one operation. `unknown`: it did not answer, so nothing is decided. */
export type OperationAnswer = 'running' | 'not-running' | 'unknown'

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
 * An operation alert still `in-progress` and silent for the whole grace, with the alert
 * centre up for as long: worth asking its producer about. Nothing more is decided here.
 */
export function isOperationCandidate(
  alert: Pick<Alert, 'id' | 'status' | 'updatedAt'>,
  bootAt: number,
  now: number,
): boolean {
  return (
    isOperationAlertId(alert.id) &&
    alert.status === 'in-progress' &&
    now - alert.updatedAt >= OPERATION_REASSERT_GRACE_MS &&
    now - bootAt >= OPERATION_REASSERT_GRACE_MS
  )
}

/** What the closed alert tells the operator. */
export function interruptedMessage(alert: Pick<Alert, 'id' | 'metadata'>): string {
  const modelId = alert.metadata?.['modelId']
  if (alert.id.startsWith(MODEL_DOWNLOAD_ALERT_PREFIX) && typeof modelId === 'string') {
    return `Model "${modelId}" download ${INTERRUPTED_BY_RESTART}`
  }
  return `Export ${INTERRUPTED_BY_RESTART}`
}
