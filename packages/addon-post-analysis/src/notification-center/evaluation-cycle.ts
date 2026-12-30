/**
 * Extracted from NotificationCenter (consumeEventAndReport, onChain, scheduleEvaluation).
 * The class method forwards private state through {@link EvaluationCycleHost}.
 */

import type { NcIncomingEvent, NcIntakeReport } from './event-intake.js'
import { deliveryForKind } from './event-intake.js'
import type { IScopedLogger } from '@dominevo/types'

export interface EvaluationCycleHost {
  evalChain: Promise<void>
  evaluateAndEnqueue(event: NcIncomingEvent): Promise<NcIntakeReport>
  readonly evaluationActive: boolean
  /** Deliver the rows that are ready now, instead of at the outbox's next tick. */
  deliverNow(): Promise<void>
  readonly logger: IScopedLogger
}

/**
 * The same consumption, awaited, with the verdict returned. Identical code
 * path — {@link consumeEvent} is this function with the report discarded — so
 * a producer that reads the report is testing what the live producers do, not
 * a parallel implementation of it.
 */
export async function consumeEventAndReport(
  host: EvaluationCycleHost,
  event: NcIncomingEvent,
): Promise<NcIntakeReport> {
  if (!host.evaluationActive) {
    return {
      recordId: event.subject.recordId,
      kind: event.kind,
      delivery: deliveryForKind(event.kind),
      origin: event.origin,
      candidates: 0,
      outcomes: [],
      droppedBy: 'evaluation-inactive',
    }
  }
  // Ride the SAME serialized chain: a report that jumped the queue would see
  // a cooldown state the live path had not reached yet.
  const result = host.evalChain.then(() => host.evaluateAndEnqueue(event))
  host.evalChain = result.then(
    () => undefined,
    () => undefined,
  )
  return result
}
/**
 * Append one piece of grouped work (D692) to the serialized chain, with the same
 * catch-and-WARN shape as {@link scheduleEvaluation}. Returns the step's own promise.
 */
export function onChain(
  host: EvaluationCycleHost,
  name: string,
  run: () => Promise<void>,
  deviceId: number,
): Promise<void> {
  const step = host.evalChain.then(async () => {
    try {
      await run()
    } catch (err) {
      host.logger.warn('grouped notification step failed', {
        tags: { deviceId },
        meta: { step: name, error: String(err) },
      })
    }
  })
  host.evalChain = step
  return step
}
/**
 * A change of a device (a press, a door) is told at once: its rows do not wait for the outbox's
 * tick (D1334). Not awaited by the chain, so a slow send never holds up the next evaluation; a
 * failure leaves the rows to the tick.
 */
function deliverDeviceEvent(
  host: EvaluationCycleHost,
  event: NcIncomingEvent,
  report: NcIntakeReport,
): void {
  if (event.kind !== 'device-event') return
  if (!report.outcomes.some((outcome) => outcome.enqueued > 0)) return
  void host.deliverNow().catch((err: unknown) => {
    host.logger.warn('immediate delivery of a device event failed: the next tick retries', {
      tags: event.log().tags,
      meta: { eventId: report.recordId, error: String(err) },
    })
  })
}

/** Append one evaluation to the serialized chain (see {@link evalChain}). */
export function scheduleEvaluation(host: EvaluationCycleHost, event: NcIncomingEvent): void {
  host.evalChain = host.evalChain.then(async () => {
    try {
      deliverDeviceEvent(host, event, await host.evaluateAndEnqueue(event))
    } catch (err) {
      const ctx = event.log()
      host.logger.warn('rule evaluation failed', {
        tags: ctx.tags,
        meta: { ...ctx.meta, kind: event.kind, origin: event.origin, error: String(err) },
      })
    }
  })
}
