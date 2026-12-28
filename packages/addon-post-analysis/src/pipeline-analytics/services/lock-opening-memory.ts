/**
 * WHAT A LOCK'S SLICE TELLS THAT WAS NOT TOLD YET (planning#1683, planning#1702).
 *
 * A lock reports one opening as several changes, and a linked door contact replaces its word with
 * `door-open` (D984). Two readers ask two questions of the same slices, so there are two memories:
 *
 * - {@link LockBoltMemory}, for "when it opens" / "when it locks": which side the BOLT was last
 *   seen on. An edge is the bolt changing side, whatever the door does meanwhile.
 * - {@link LockOpeningMemory}, for the rules of the ALARM: an open door is an opening too, and one
 *   opening told by several words is one. This is what every lock rule heard before D1308.
 *
 * A word that is no side (`locking`, `jammed`…) moves neither: jammed between two `unlocked` is
 * still one opening. In memory only. After a restart the first word seeds them (the gate's own
 * first sighting), and a lock never seen has told nothing.
 */
import { lockBoltWordOf, type NcSensorRaised, sensorRaisedOf } from '@dominevo/types'
import {
  LOCK_DOOR_OPEN_WORD,
  lockRaisedForAlarm,
} from '../../notification-center/lock-door-edge.js'

/** Within this of the last opening word, an open door belongs to the same opening. */
export const LOCK_SAME_OPENING_MS = 30_000

interface LockSide {
  readonly raised: boolean
  readonly word: string
  readonly atMs: number
}

/** The alarm's memory: is this word a second telling of the same opening (or locking)? */
export class LockOpeningMemory {
  private readonly sides = new Map<number, LockSide>()

  /** Remember this word; `true` = the side it tells was already told. */
  note(deviceId: number, word: string, atMs: number): boolean {
    const raised = lockRaisedForAlarm({ state: word })
    if (typeof raised !== 'boolean') return false
    const prior = this.sides.get(deviceId)
    this.sides.set(deviceId, { raised, word, atMs })
    if (prior === undefined || prior.raised !== raised) return false
    const openedAgain =
      word === LOCK_DOOR_OPEN_WORD &&
      prior.word !== LOCK_DOOR_OPEN_WORD &&
      atMs - prior.atMs > LOCK_SAME_OPENING_MS
    return !openedAgain
  }
}

/** The bolt's memory: did this slice show the bolt changing side? */
export class LockBoltMemory {
  private readonly sides = new Map<number, boolean>()

  /**
   * `true` = the bolt opened, `false` = it locked, `'neither'` = it did not change side, or the
   * slice does not say. An unknown bolt moves nothing: the next word that is known decides.
   */
  note(deviceId: number, slice: Readonly<Record<string, unknown>>): NcSensorRaised {
    const word = lockBoltWordOf(slice)
    const raised = word === undefined ? 'neither' : sensorRaisedOf('lock', { state: word })
    if (typeof raised !== 'boolean') return 'neither'
    const prior = this.sides.get(deviceId)
    this.sides.set(deviceId, raised)
    // A bolt first seen thrown behind an open door did not lock just now.
    const foundLocked = prior === undefined && !raised && slice['state'] === LOCK_DOOR_OPEN_WORD
    return prior === raised || foundLocked ? 'neither' : raised
  }
}
