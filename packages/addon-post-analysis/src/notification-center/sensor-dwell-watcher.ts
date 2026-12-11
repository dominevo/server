/**
 * The pure core of a sensor DWELL (planning#1145): one episode per
 * `(ruleId, sensorId)`, started by the sensor reading in the rule's state,
 * due at `since + afterSec`, repeated on its own clock, ended by the sensor
 * leaving the state. The clock is always passed in — nothing here reads time,
 * touches a store or sets a timer (`sensor-dwell-watch.ts` is the host).
 *
 * Rules the core keeps on purpose:
 *  - `since` is the slice's own `lastChangedAt` on first sight and never moves
 *    while the sensor stays in the state: an availability recovery re-stamps the
 *    slice without the door having moved.
 *  - An UNKNOWN reading (failed read, no level) changes nothing (D49, D393).
 *  - A live EDGE is a reading and ends an episode at once; a RECONCILE read
 *    ends it only after two agreeing reads, so one odd read cannot drop it.
 *  - A deadline that passed while the hub was down fires ONCE (`due` returns one
 *    entry per episode, and `markFired` restarts the repeat clock from the fire).
 */

export interface DwellRuleSpec {
  readonly ruleId: string
  /** The level the rule waits in: `raised` = open/wet/unlocked…, `cleared` = the secure side. */
  readonly state: 'raised' | 'cleared'
  readonly afterMs: number
  readonly repeatEveryMs?: number
  /** Repeats AFTER the first notice; absent = until the sensor leaves the state. */
  readonly maxRepeats?: number
  readonly notifyOnEnd: boolean
}

export interface DwellSensor {
  readonly sensorId: number
  readonly kind: string
}

/** A sensor reading: `level` is `undefined` when it cannot be told (D393). */
export interface DwellReading {
  readonly level: boolean | undefined
  readonly changedAt: number | undefined
}

export interface DwellEpisode extends DwellSensor {
  readonly ruleId: string
  readonly since: number
  /** Notices sent so far (the first one included). */
  readonly firedCount: number
  readonly lastFiredAt: number
  /**
   * Showers within one open window: bumped when a gate read false after a notice went
   * (the rain stopped), so the next time the gate passes the notice is a NEW one with
   * its own dedupe key. Persisted — a restart must not reuse a sent key.
   */
  readonly gateEpoch: number
  /**
   * A dwell notice was DELIVERED for this window, in any epoch. Never reset by a reopen:
   * the end follow-up keys on it, not on the count of the current shower.
   */
  readonly notified: boolean
  /** Since when the gate has read FALSE without a break; 0 = it has not (or reads true). */
  readonly gateFalseSince: number
  /** Consecutive RECONCILE reads that saw the sensor out of the state. */
  readonly clearReads: number
}

export type DwellChange =
  | { readonly type: 'none' }
  | { readonly type: 'started'; readonly episode: DwellEpisode }
  | { readonly type: 'ended'; readonly episode: DwellEpisode; readonly notify: boolean }

export interface DwellDue {
  readonly episode: DwellEpisode
  readonly phase: 'first' | 'repeat'
  /** 0 for the first notice, 1.. for a repeat. */
  readonly n: number
  /** The instant this notice was planned for (stable across a replay). */
  readonly deadlineMs: number
}

export type DwellSource = 'event' | 'read'

/**
 * How long a gate must read false WITHOUT A BREAK before the next pass of it counts as a
 * new shower. Drizzle that reads 0 between drops must not re-notify every tick.
 */
export const DWELL_GATE_DRY_MS = 30 * 60_000

/** Reads of a sensor out of the state that end an episode (reconcile only). */
const CLEAR_READS_TO_END = 2

export function dwellEpisodeKey(ruleId: string, sensorId: number): string {
  return `${ruleId}:${String(sensorId)}`
}

function keyOf(episode: DwellEpisode): string {
  return dwellEpisodeKey(episode.ruleId, episode.sensorId)
}

/** When the next notice of an episode is due; `null` = none is owed. */
export function nextDwellDeadline(rule: DwellRuleSpec, episode: DwellEpisode): number | null {
  if (episode.firedCount === 0) return episode.since + rule.afterMs
  if (rule.repeatEveryMs === undefined) return null
  if (rule.maxRepeats !== undefined && episode.firedCount - 1 >= rule.maxRepeats) return null
  return episode.lastFiredAt + rule.repeatEveryMs
}

export class SensorDwellWatcher {
  private readonly open = new Map<string, DwellEpisode>()

  hydrate(rows: readonly DwellEpisode[]): void {
    this.open.clear()
    for (const row of rows) this.open.set(keyOf(row), row)
  }

  episodes(): readonly DwellEpisode[] {
    return [...this.open.values()]
  }

  get(ruleId: string, sensorId: number): DwellEpisode | undefined {
    return this.open.get(dwellEpisodeKey(ruleId, sensorId))
  }

  observe(
    rule: DwellRuleSpec,
    sensor: DwellSensor,
    reading: DwellReading,
    nowMs: number,
    source: DwellSource,
  ): DwellChange {
    if (reading.level === undefined) return { type: 'none' }
    const key = dwellEpisodeKey(rule.ruleId, sensor.sensorId)
    const episode = this.open.get(key)
    const inState = reading.level === (rule.state === 'raised')
    if (inState) {
      if (episode === undefined) {
        const since = Math.min(reading.changedAt ?? nowMs, nowMs)
        const started: DwellEpisode = {
          ruleId: rule.ruleId,
          sensorId: sensor.sensorId,
          kind: sensor.kind,
          since,
          firedCount: 0,
          lastFiredAt: 0,
          gateEpoch: 0,
          notified: false,
          gateFalseSince: 0,
          clearReads: 0,
        }
        this.open.set(key, started)
        return { type: 'started', episode: started }
      }
      if (episode.clearReads > 0) this.open.set(key, { ...episode, clearReads: 0 })
      return { type: 'none' }
    }
    if (episode === undefined) return { type: 'none' }
    if (source === 'read' && episode.clearReads + 1 < CLEAR_READS_TO_END) {
      this.open.set(key, { ...episode, clearReads: episode.clearReads + 1 })
      return { type: 'none' }
    }
    this.open.delete(key)
    return { type: 'ended', episode, notify: rule.notifyOnEnd && episode.notified }
  }

  /** The notices owed at `nowMs`: at most ONE per episode, however late. */
  due(rules: ReadonlyMap<string, DwellRuleSpec>, nowMs: number): readonly DwellDue[] {
    const owed: DwellDue[] = []
    for (const episode of this.open.values()) {
      const rule = rules.get(episode.ruleId)
      if (rule === undefined) continue
      const deadlineMs = nextDwellDeadline(rule, episode)
      if (deadlineMs === null || deadlineMs > nowMs) continue
      owed.push({
        episode,
        phase: episode.firedCount === 0 ? 'first' : 'repeat',
        n: episode.firedCount,
        deadlineMs,
      })
    }
    return owed
  }

  markFired(key: string, nowMs: number): DwellEpisode | undefined {
    const episode = this.open.get(key)
    if (episode === undefined) return undefined
    const fired = {
      ...episode,
      firedCount: episode.firedCount + 1,
      lastFiredAt: nowMs,
      notified: true,
      gateFalseSince: 0,
    }
    this.open.set(key, fired)
    return fired
  }

  /**
   * One FRESH read of the rule's gates for an episode that has notified. `true` clears the
   * dry clock; `null` neither starts nor clears it (an unreadable station is not dry);
   * `false` starts it, and once it has read false for {@link DWELL_GATE_DRY_MS} without a
   * break the window is reopened: a new epoch and a zero count, so the next pass of the gate
   * notifies as a first notice, overdue at once (`since` is the window's fact and stays).
   */
  observeGate(
    key: string,
    gate: boolean | null,
    nowMs: number,
  ):
    | {
        readonly episode: DwellEpisode
        readonly change: 'none' | 'started' | 'cleared' | 'reopened'
      }
    | undefined {
    const episode = this.open.get(key)
    if (episode === undefined || episode.firedCount === 0) return undefined
    // An unreadable read restarts the dry clock: it counts only time actually observed dry.
    if (gate === null || gate) {
      if (episode.gateFalseSince === 0) return undefined
      const cleared = { ...episode, gateFalseSince: 0 }
      this.open.set(key, cleared)
      return { episode: cleared, change: 'cleared' }
    }
    if (episode.gateFalseSince === 0) {
      const started = { ...episode, gateFalseSince: nowMs }
      this.open.set(key, started)
      return { episode: started, change: 'started' }
    }
    if (nowMs - episode.gateFalseSince < DWELL_GATE_DRY_MS) return undefined
    const reopened = {
      ...episode,
      gateEpoch: episode.gateEpoch + 1,
      firedCount: 0,
      gateFalseSince: 0,
    }
    this.open.set(key, reopened)
    return { episode: reopened, change: 'reopened' }
  }

  /** Drop the episodes whose rule is no longer watched; returns them for the store. */
  dropUnwatched(rules: ReadonlyMap<string, DwellRuleSpec>): readonly DwellEpisode[] {
    const dropped: DwellEpisode[] = []
    for (const [key, episode] of this.open) {
      if (rules.has(episode.ruleId)) continue
      this.open.delete(key)
      dropped.push(episode)
    }
    return dropped
  }

  /** Drop one episode (its rule no longer covers the sensor); returns it for the store. */
  drop(ruleId: string, sensorId: number): DwellEpisode | undefined {
    const key = dwellEpisodeKey(ruleId, sensorId)
    const episode = this.open.get(key)
    this.open.delete(key)
    return episode
  }

  evictDevice(sensorId: number): readonly DwellEpisode[] {
    const dropped: DwellEpisode[] = []
    for (const [key, episode] of this.open) {
      if (episode.sensorId !== sensorId) continue
      this.open.delete(key)
      dropped.push(episode)
    }
    return dropped
  }
}
