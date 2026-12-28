/**
 * WHEN a level (a lock's word, a contact's boolean) last changed: the one rule a provider
 * applies before it writes a slice's change stamp. A level equal to the known one keeps its time.
 * One that differs from a known level is a change, also when it was only read again after a
 * restart or a lost link: with no time of its own it happened now. A level with nothing known
 * before it has an unknown time. Consumers read the stamp as three things:
 *
 *  - `0`: a placeholder, nobody has read the device;
 *  - {@link UNKNOWN_CHANGE_TIME}: a value that was read, whose change nobody saw;
 *  - anything else: the instant the level changed.
 */

/** A known value whose change time is unknown: not a placeholder, and never a fresh change. */
export const UNKNOWN_CHANGE_TIME = 1

export interface LevelChangeInput {
  /** The level just learned equals the one the slice holds. */
  readonly sameLevel: boolean
  /** The slice's change stamp; `0`, `null` or absent means its value was never read. */
  readonly priorChangedAt: number | null | undefined
  /**
   * Is the slice's level one somebody read? Default: its stamp says so. A cap whose stamp is not
   * the level's own (motion keeps the last rise) says it here.
   */
  readonly priorRead?: boolean
  /** When the level changed, if whoever reports it knows; `null` for a value merely read. */
  readonly changedAt: number | null
  /** The clock: the time of a change found by a read. */
  readonly now: number
}

export type LevelChangeStamp = {
  /** `kept`: the level did not move. `changed`: at a known time. `unknown`: at an unknown one. */
  readonly kind: 'kept' | 'changed' | 'unknown'
  readonly at: number
}

/** True when a change stamp belongs to a value somebody read (not a placeholder). */
export function isReadChangeStamp(stamp: number | null | undefined): stamp is number {
  return typeof stamp === 'number' && Number.isFinite(stamp) && stamp > 0
}

/**
 * True when a change stamp is a real instant: neither the placeholder `0` nor
 * {@link UNKNOWN_CHANGE_TIME}. Ask it before an age, a deadline or an order is computed from one.
 */
export function isKnownChangeTime(stamp: unknown): stamp is number {
  return typeof stamp === 'number' && Number.isFinite(stamp) && stamp > UNKNOWN_CHANGE_TIME
}

export function levelChangeStamp(input: LevelChangeInput): LevelChangeStamp {
  if (input.sameLevel && isReadChangeStamp(input.priorChangedAt)) {
    return { kind: 'kept', at: input.priorChangedAt }
  }
  if (input.changedAt !== null) return { kind: 'changed', at: input.changedAt }
  const priorRead = input.priorRead ?? isReadChangeStamp(input.priorChangedAt)
  return priorRead && !input.sameLevel
    ? { kind: 'changed', at: input.now }
    : { kind: 'unknown', at: UNKNOWN_CHANGE_TIME }
}
