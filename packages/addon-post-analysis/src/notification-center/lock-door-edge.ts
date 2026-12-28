/**
 * A LOCK HAS TWO READERS (D1308, planning#1702).
 *
 * A linked door contact replaces a lock's word with `door-open`. For the ALARM that is an opening,
 * whatever the bolt says: a door that opens on an armed house must be heard. For everybody else
 * "when it opens" is about the bolt, and the door is not the bolt.
 *
 * The subject of a rule therefore carries the bolt's edge (`sensorRaised`), and beside it what the
 * alarm hears when that differs. Which rules those are is `ruleHearsDoorAsAlarm`: in doubt the door
 * is heard. Which of the two a rule is judged on is asked HERE, so the
 * evaluation, the camera capture and the text of the notification cannot disagree.
 */
import { type NcSensorRaised, sensorRaisedOf } from '@dominevo/types'

/** The word a linked door contact puts in the place of the lock's own (D984). */
export const LOCK_DOOR_OPEN_WORD = 'door-open'

/** Which way a lock's word goes for the alarm. `sensorRaisedOf` answers for the bolt. */
export function lockRaisedForAlarm(
  value: Readonly<Record<string, unknown>> | null,
): NcSensorRaised | undefined {
  if (value !== null && value['state'] === LOCK_DOOR_OPEN_WORD) return true
  return sensorRaisedOf('lock', value)
}

/** The edge of a sensor as a subject carries it. */
export interface NcSensorEdgeReading {
  /** For a lock, the BOLT's. */
  readonly sensorRaised?: NcSensorRaised
  /** A lock only, and only when it differs: the edge the alarm's rules are judged on. */
  readonly sensorRaisedForAlarm?: NcSensorRaised
  /**
   * The bolt moved while the lock's word stayed `door-open`. The alarm and the rules that name no
   * edge are judged on the word, which did not change: they do not hear it.
   */
  readonly behindOpenDoor?: true
}

/** The edge THIS rule is judged on. */
export function sensorRaisedForRule(
  reading: NcSensorEdgeReading,
  hearsDoor: () => boolean,
): NcSensorRaised | undefined {
  const { sensorRaised, sensorRaisedForAlarm } = reading
  if (sensorRaisedForAlarm === undefined) return sensorRaised
  return hearsDoor() ? sensorRaisedForAlarm : sensorRaised
}

/** What the row of a rule that fired says: the edge it fired on, and the word of that edge. */
export interface NcSensorEdgeTold {
  readonly sensorRaised?: NcSensorRaised
  readonly sensorState?: string
}

/**
 * The bolt can move in the same change that opens the door: a rule that names an edge fired on the
 * bolt, and is told with the bolt's word, never the door's.
 */
export function sensorEdgeTold(
  reading: NcSensorEdgeReading & { readonly sensorState?: string },
  namesAnEdge: boolean,
  hearsDoor: () => boolean,
): NcSensorEdgeTold {
  const { sensorState } = reading
  const sensorRaised = sensorRaisedForRule(reading, hearsDoor)
  const onTheBolt =
    namesAnEdge &&
    sensorState === LOCK_DOOR_OPEN_WORD &&
    typeof sensorRaised === 'boolean' &&
    !hearsDoor()
  const word = onTheBolt ? (sensorRaised ? 'unlocked' : 'locked') : sensorState
  return {
    ...(sensorRaised !== undefined ? { sensorRaised } : {}),
    ...(word !== undefined ? { sensorState: word } : {}),
  }
}
