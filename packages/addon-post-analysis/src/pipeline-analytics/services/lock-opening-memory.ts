/**
 * ONE OPENING, TOLD ONCE (planning#1683).
 *
 * A lock can report one opening as several changes: a badge pulls the latch (`door-open`) and
 * the latch falls back (`unlocked`); a motor goes `unlocked → unlocking → unlocked`. Each is a
 * real change - it takes a timeline row and a rule that names no edge hears it - but a rule
 * that fires "when it opens" must hear the first one only. This remembers the side each lock
 * last SETTLED on, and says when an edge tells a side that was already told.
 *
 * Which word is which side is `sensorRaisedOf`'s table, never a second one. A word that is no
 * side (`locking`, `jammed`…) moves nothing: jammed between two `unlocked` is still one opening.
 *
 * The exception is the latch: a lock left unlocked whose latch is pulled again is somebody
 * opening the door, so `door-open` long after the last opening word is a NEW opening.
 *
 * In memory only. After a restart the first word seeds it (the gate's own first sighting),
 * and a lock never seen has told nothing.
 */
import { sensorRaisedOf } from '@dominevo/types'

/** Within this of the last opening word, a pulled latch belongs to the same opening. */
export const LOCK_SAME_OPENING_MS = 30_000

const LATCH_WORD = 'door-open'

interface LockSide {
  readonly raised: boolean
  readonly word: string
  readonly atMs: number
}

export class LockOpeningMemory {
  private readonly sides = new Map<number, LockSide>()

  /** Remember this word; `true` = the side it tells was already told. */
  note(deviceId: number, word: string, atMs: number): boolean {
    const raised = sensorRaisedOf('lock', { state: word })
    if (typeof raised !== 'boolean') return false
    const prior = this.sides.get(deviceId)
    this.sides.set(deviceId, { raised, word, atMs })
    if (prior === undefined || prior.raised !== raised) return false
    const pulledAgain =
      word === LATCH_WORD &&
      prior.word !== LATCH_WORD &&
      atMs - prior.atMs > LOCK_SAME_OPENING_MS
    return !pulledAgain
  }
}
