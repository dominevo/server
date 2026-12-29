import { levelChangeStamp, UNKNOWN_CHANGE_TIME } from '@dominevo/types'

/**
 * What a Homematic slice's CHANGE timestamp (`lastChangedAt`, and `motion`'s
 * `lastDetectedAt`) may claim, per where the value came from.
 *
 * ## The cross-package convention this module obeys
 *
 * Consumers (`addon-post-analysis`: the sensor-transition gate and the alarm's
 * `alarm-openings`) read a change timestamp as three things, and a provider
 * must write exactly one of them:
 *
 *  - `0` — a PLACEHOLDER. Nobody has read the device; the value beside it is a
 *    constructor's guess (`COLD_LOCK`'s `unlocked`, `COLD_COVER`'s `closed`).
 *    The gate drops it (`cold-slice`), the alarm reads it as `unknown`.
 *  - `1` ({@link HM_SEEDED_CHANGED_AT}) — a KNOWN value nobody can date. The
 *    alarm reads it as a real open/secure reading (an arm check blocks on a lock
 *    that is really unlocked); the gate's first sighting seeds it as a baseline
 *    instead of emitting it. A restored time is as silent there.
 *  - recent — a change that happened at that instant. A first sighting of an
 *    active value carrying it is an EVENT, and while the panel is armed an
 *    event on an opening can fire the siren.
 *
 * ## A value replayed by the feed (`seed`)
 *
 * After a respawn the library reads every value again and the feed replays it
 * through the same decoders. That read says WHAT the value is, never WHEN it
 * changed: XML-RPC's `getParamset` / `getValue` carry no timestamp, the library's
 * own `receivedAt` is the moment IT read the value, and the CCU's ReGa
 * `Timestamp()` is the last update, not the last change. So the value is compared
 * with the last one known, the slice a restart restored included
 * (`levelChangeStamp`):
 *
 *  - equal: the slice's time stays. A lock unlocked for hours is not an unlock
 *    that just happened, and a real time is not lost;
 *  - different: it changed while nobody listened, and that is a change NOW, once.
 *    An opening during a restart reaches the gate and the alarm;
 *  - nothing known before it: `1`.
 *
 * The values are fresh when the feed attaches: the library keeps none on disk, and one it
 * has not read is `null`, which dates nothing. After a lost link the library reads them
 * again and tells the ones that changed as live values, stamped with that reading. So it does
 * with one it could not read at first, changed or not: only another level is a change.
 * `CONNECTED` comes after them, and its replay confirms what the slice then holds.
 *
 * Measurement stamps (`lastFetchedAt`) are NOT change stamps and keep `now` —
 * the value WAS fetched then.
 */

/** A known value whose change time is unknown. See the module header. */
export const HM_SEEDED_CHANGED_AT = UNKNOWN_CHANGE_TIME

/** Where a value reached the child from: a live CCU event, or a replay of the cache. */
export type HmValueOrigin = 'live' | 'seed'

/**
 * The change stamp for one decoded update: the time of the last known level when the level did not
 * move (also for a live value, the first one after a read that failed), the event's time for a live
 * change, `now` for one found by a replay, and {@link HM_SEEDED_CHANGED_AT} for a replayed value
 * with nothing known before it. `previousRead` is for motion, whose stamp is its last rise and not
 * a sign that the level was read.
 */
export function changeStamp(
  origin: HmValueOrigin,
  now: number,
  previousChangedAt: number | null,
  levelUnchanged: boolean,
  previousRead?: boolean,
): number {
  return levelChangeStamp({
    sameLevel: levelUnchanged,
    priorChangedAt: previousChangedAt,
    ...(previousRead !== undefined ? { priorRead: previousRead } : {}),
    changedAt: origin === 'live' ? now : null,
    now,
  }).at
}

/** A slice whose change is stamped on `lastChangedAt`. */
export interface HmChangeStamped {
  readonly lastChangedAt: number
}

/** What a cover's change stamp dates: a move of its position, also while its state word stays. */
export interface HmCoverLevel extends HmChangeStamped {
  readonly state: string
  readonly position: number | null
}

/**
 * Re-stamp a cover's decoded result for its origin. Decoders stay pure and stamp `now`; it is
 * corrected here. A live report at the same position is no movement: the library also tells a value
 * it had lost and read again. A replay goes by the state word alone.
 */
export function stampCover<T extends HmCoverLevel>(origin: HmValueOrigin, previous: T, next: T): T {
  const levelUnchanged =
    next.state === previous.state && (origin === 'seed' || next.position === previous.position)
  return {
    ...next,
    lastChangedAt: changeStamp(origin, next.lastChangedAt, previous.lastChangedAt, levelUnchanged),
  }
}
