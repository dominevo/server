/**
 * The activation history of a linked trigger, read from its block's run traces
 * (`coreBlocks.getTraces`): the runs that fired, newest first, each with the
 * source event that started it and how it ended. A skipped evaluation is not an
 * activation and never appears.
 */
import type { AutomationRunTrace } from '@dominevo/types'
import { runFailures } from '../../../../pages/build/flow/trace-view'

/** How many activations the row's dialog lists. */
export const TRIGGER_HISTORY_LIMIT = 20

export type ActivationOutcome = 'ok' | 'failed'

export interface Activation {
  readonly runId: string
  readonly at: number
  readonly outcome: ActivationOutcome
  /** The source event as the trace names it: `PRESS_SHORT · channel 2`; null when the trace holds none. */
  readonly event: string | null
  /** The first failure's message; null when the run succeeded. */
  readonly message: string | null
}

function textVar(trace: AutomationRunTrace, key: string): string | null {
  const value = trace.trigger.vars[key]
  return typeof value === 'string' && value !== '' ? value : null
}

function numberVar(trace: AutomationRunTrace, key: string): number | null {
  const value = trace.trigger.vars[key]
  return typeof value === 'number' ? value : null
}

export function eventLabelOf(trace: AutomationRunTrace): string | null {
  const eventType = textVar(trace, 'eventType')
  if (eventType === null) return null
  const source = textVar(trace, 'sourceId')
  return source === null ? eventType : `${eventType} · ${source}`
}

/** A run fired the actions when it ran, failed or was stopped; a `skipped-*` outcome never did. */
function isActivation(trace: AutomationRunTrace): boolean {
  return !trace.outcome.startsWith('skipped-')
}

/**
 * The activations of ONE source device, newest first. A linked-trigger block may
 * watch several sources, so a row keeps only the runs whose trigger named its
 * device; a trace that names no device is kept (the block has one source).
 */
export function activationsOf(
  traces: readonly AutomationRunTrace[],
  sourceDeviceId: number,
  limit: number = TRIGGER_HISTORY_LIMIT,
): readonly Activation[] {
  return traces
    .toReversed()
    .filter(isActivation)
    .filter((trace) => {
      const id = numberVar(trace, 'deviceId')
      return id === null || id === sourceDeviceId
    })
    .slice(0, limit)
    .map((trace): Activation => {
      const failed = trace.outcome === 'failed' || trace.outcome === 'aborted'
      return {
        runId: trace.runId,
        at: trace.lastAt,
        outcome: failed ? 'failed' : 'ok',
        event: eventLabelOf(trace),
        message: failed ? (runFailures(trace)[0]?.message ?? trace.trigger.reason) : null,
      }
    })
}
