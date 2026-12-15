import type { NetConnectionStep } from '@dominevo/types'
import { refusalLogMeta } from '../reach/share-backend.js'

/**
 * The log fields of the first failed step of a connection test: its reason, the worker's detail
 * (scrubbed of any password before it reached a step) and its status. Empty when nothing failed.
 */
export function failedStepMeta(
  steps: readonly NetConnectionStep[],
): Readonly<Record<string, string>> {
  const failed = steps.find((step) => step.outcome === 'failed')
  if (failed === undefined) return {}
  return {
    failedStep: failed.step,
    ...refusalLogMeta({
      reason: failed.reason ?? 'failed',
      detail: failed.detail ?? '',
    }),
  }
}
