/** Every change the engine makes to what is stored with a rule (D1291). */
import type { TimedSummaryLedger, TimedSummaryProgress } from './summary-types.js'

type LedgerChange = (ledger: TimedSummaryLedger) => TimedSummaryLedger

/** The rule is done with every window up to this one. */
export function doneThrough(windowEndMs: number): LedgerChange {
  return ({ progress: _done, ...ledger }) => ({
    ...ledger,
    generatedAt: Math.max(ledger.generatedAt ?? 0, windowEndMs),
  })
}

/** The window is being tried since then. */
export function trying(windowEndMs: number, firstTriedMs: number): LedgerChange {
  return (ledger) => ({
    ...ledger,
    progress: { windowEndMs, firstTriedMs, settledTargetIds: [] },
  })
}

/** A target is done with the window; `sent`: it took the summary. */
export function settled(
  windowEndMs: number,
  targetId: string,
  nowMs: number,
  sent: boolean,
): LedgerChange {
  return (ledger) => {
    const progress: TimedSummaryProgress =
      ledger.progress?.windowEndMs === windowEndMs
        ? ledger.progress
        : { windowEndMs, firstTriedMs: nowMs, settledTargetIds: [] }
    return {
      ...ledger,
      ...(sent ? { lastSentAt: nowMs } : {}),
      progress: {
        ...progress,
        settledTargetIds: [...new Set([...progress.settledTargetIds, targetId])],
      },
    }
  }
}
