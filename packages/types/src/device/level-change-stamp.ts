/**
 * WHEN a level (a lock's word, a contact's boolean) last changed: the one rule a provider
 * applies before it writes a slice's change stamp. Consumers read the stamp as three things:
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
  /** When the level changed, if whoever reports it knows; `null` for a value merely read. */
  readonly changedAt: number | null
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

export function levelChangeStamp(input: LevelChangeInput): LevelChangeStamp {
  if (input.sameLevel && isReadChangeStamp(input.priorChangedAt)) {
    return { kind: 'kept', at: input.priorChangedAt }
  }
  if (input.changedAt === null) return { kind: 'unknown', at: UNKNOWN_CHANGE_TIME }
  return { kind: 'changed', at: input.changedAt }
}
