/**
 * The hub's run ledger as one automation writes it: the cooldown stamp and the holds are read ONCE
 * at start, the traces go out through one ordered chain, and equal skips are folded before they do.
 */
import type { LinkPause } from '../link-pause.js'
import type { OnForHold } from '../on-for.js'
import { type AutomationRunTrace, isSkippedTrace, mergeSkipTraces } from '../trace.js'
import type { TimerHandle } from '../hold.js'
import { type AutomationHost, type AutomationLog, errorText } from './host.js'

/** Skips that repeat are folded into one trace; it goes to the hub after this. */
const SKIP_FLUSH_MS = 5_000

interface RunReport {
  readonly trace?: AutomationRunTrace
  readonly runStartedAt?: number
  readonly linkPauses?: LinkPause[]
}

export class RunLedger {
  private readonly log: AutomationLog
  private sendChain: Promise<void> = Promise.resolve()
  private pendingSkip: AutomationRunTrace | undefined
  private skipTimer: TimerHandle | undefined
  private closed = false

  constructor(
    private readonly host: AutomationHost,
    private readonly keepTraces: number,
  ) {
    this.log = host.logger
  }

  /** The holds, in the same ordered chain, but a failure REJECTS: the caller knows the hold is not durable. */
  persistHolds(holds: readonly OnForHold[]): Promise<void> {
    const blockId = this.host.blockId
    if (blockId === null) return Promise.resolve()
    const written = this.sendChain.then(() =>
      this.host.api.coreBlocks.reportAutomationRun.mutate({
        blockId,
        keepTraces: this.keepTraces,
        onForHolds: [...holds],
      }),
    )
    this.sendChain = written.then(
      () => undefined,
      () => undefined,
    )
    return written.then(() => undefined)
  }

  /** Never rejects: a ledger that cannot be written is logged and the automation goes on. */
  send(report: RunReport): Promise<void> {
    const blockId = this.host.blockId
    if (blockId === null) return Promise.resolve()
    this.sendChain = this.sendChain.then(async () => {
      try {
        await this.host.api.coreBlocks.reportAutomationRun.mutate({
          blockId,
          keepTraces: this.keepTraces,
          ...report,
        })
      } catch (error: unknown) {
        this.log.warn('could not report the run to the hub ledger', {
          blockId,
          error: errorText(error),
        })
      }
    })
    return this.sendChain
  }

  flushSkip(): void {
    if (this.skipTimer !== undefined) {
      this.host.clock.clearTimeout(this.skipTimer)
      this.skipTimer = undefined
    }
    if (this.pendingSkip === undefined) return
    const trace = this.pendingSkip
    this.pendingSkip = undefined
    void this.send({ trace })
  }

  /** A skip identical to the one waiting is COUNTED on it; anything else flushes it first. */
  record(trace: AutomationRunTrace): void {
    if (!isSkippedTrace(trace) || this.closed) {
      this.flushSkip()
      void this.send({ trace })
      return
    }
    if (this.pendingSkip !== undefined) {
      const merged = mergeSkipTraces(this.pendingSkip, trace)
      if (merged !== null) {
        this.pendingSkip = merged
        return
      }
      this.flushSkip()
    }
    this.pendingSkip = trace
    this.skipTimer = this.host.clock.setTimeout(() => this.flushSkip(), SKIP_FLUSH_MS)
  }

  /** What waits goes out now, and nothing after this arms a timer. */
  close(): void {
    this.closed = true
    this.flushSkip()
  }
}
