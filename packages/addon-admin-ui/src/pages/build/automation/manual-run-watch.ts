/**
 * What the Run now dialog waits for (planning#1265). A request is only ASKED
 * for: the run happens in the automation's own process, so the click is answered
 * by the trace the run leaves in the history. This decides, from the traces and the
 * clock, whether that trace appeared, is still awaited, or never came.
 */
import type { AutomationRunTrace } from '@dominevo/types'

/** How long a request is awaited before the dialog says no run appeared. */
export const RUN_APPEAR_TIMEOUT_MS = 20_000

/** The polling cadence while a request is awaited. */
export const RUN_APPEAR_POLL_MS = 1_500

/** Hub and block share a host in the usual case; a little slack covers a node's skew. */
const CLOCK_SLACK_MS = 2_000

export type ManualRunWatch = 'waiting' | 'seen' | 'missing'

export interface ManualRunWatchInput {
  readonly traces: readonly Pick<AutomationRunTrace, 'startedAt' | 'trigger'>[] | undefined
  /** The hub's clock at the request (`runNow`'s answer). */
  readonly requestedAt: number
  readonly now: number
}

export function watchManualRun({ traces, requestedAt, now }: ManualRunWatchInput): ManualRunWatch {
  const answered = (traces ?? []).some(
    (trace) => trace.trigger.kind === 'manual' && trace.startedAt >= requestedAt - CLOCK_SLACK_MS,
  )
  if (answered) return 'seen'
  return now - requestedAt >= RUN_APPEAR_TIMEOUT_MS ? 'missing' : 'waiting'
}
