/**
 * What the engine remembers between two passes: until when each owed window waits and why, and what
 * was already logged. A restart forgets it; what must survive one is in the ledger of the rule.
 */
import type { DestinationMiss } from '../chosen-destinations.js'
import type { TimedSummaryProgress } from './summary-types.js'

const MAX_SAID = 1000
const NOT_KEPT = 'what the earlier try waited for is not known any more'

/** Which destinations a try left without the summary. */
export interface TimedSummaryWithout {
  readonly owed: readonly DestinationMiss[]
  readonly leftOut: readonly DestinationMiss[]
}

export interface TimedSummaryWait extends TimedSummaryWithout {
  readonly windowEndMs: number
  readonly untilMs: number
  readonly why: string
}

export class TimedSummaryMemory {
  private readonly waits = new Map<string, TimedSummaryWait>()
  private said: ReadonlySet<string> = new Set()
  /** What keeps a rule from being looked at now. */
  private readonly troubles = new Map<string, string>()

  /** Whatever this rule waits for, of any window. */
  waitOf(ruleId: string): TimedSummaryWait | null {
    return this.waits.get(ruleId) ?? null
  }

  /** What this window waits for since an earlier try; `null` also after a restart. */
  waitFor(ruleId: string, windowEndMs: number): TimedSummaryWait | null {
    const wait = this.waits.get(ruleId)
    return wait?.windowEndMs === windowEndMs ? wait : null
  }

  wait(ruleId: string, wait: TimedSummaryWait): void {
    this.waits.set(ruleId, wait)
  }

  done(ruleId: string): void {
    this.waits.delete(ruleId)
  }

  /** Forgets the rules that do not exist any more. */
  retain(ruleIds: readonly string[]): void {
    const live = new Set(ruleIds)
    for (const ruleId of this.waits.keys()) if (!live.has(ruleId)) this.waits.delete(ruleId)
    for (const id of this.troubles.keys()) if (!live.has(id)) this.troubles.delete(id)
  }

  /** Whether this trouble of the rule is new: it is said once for as long as it lasts. */
  newTrouble(ruleId: string, what: string): boolean {
    if (this.troubles.get(ruleId) === what) return false
    this.troubles.set(ruleId, what)
    return true
  }

  noTrouble(ruleId: string): void {
    this.troubles.delete(ruleId)
  }

  /** Whether this is the first time `key` is said. */
  first(key: string): boolean {
    if (this.said.has(key)) return false
    this.said = new Set([...(this.said.size >= MAX_SAID ? [] : this.said), key])
    return true
  }

  /** Who did not get a window that is given up, each with its own reason. */
  missedOf(
    ruleId: string,
    chosen: readonly string[],
    progress: Pick<TimedSummaryProgress, 'windowEndMs' | 'settledTargetIds'>,
  ): readonly DestinationMiss[] {
    const wait = this.waitFor(ruleId, progress.windowEndMs)
    const known = wait === null ? [] : [...wait.owed, ...wait.leftOut]
    return [...new Set(chosen)]
      .filter((id) => !progress.settledTargetIds.includes(id))
      .map(
        (targetId) =>
          known.find((miss) => miss.targetId === targetId) ?? {
            targetId,
            reason: 'not-known',
            detail: wait?.why ?? NOT_KEPT,
          },
      )
  }
}
