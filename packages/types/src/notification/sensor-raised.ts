/**
 * WHICH WAY A BOOLEAN SENSOR MOVED — read off the one slice a sensor event
 * persists (D640 "a sensor rule fires on the raise, the clear, or both").
 *
 * A device-event rule over a flood sensor notified on BOTH edges: water
 * detected, and back to dry. `NcConditions.sensorTransition` lets the rule
 * name one edge; this file answers, for one `SensorEvent`, which edge it is.
 *
 * NOT A SECOND TABLE. The "which boolean of this cap counts as HIGH" question
 * already has one answer, `SOURCE_CAP_ACTIVE_FIELD`
 * (`catalogs/sensor-active-state.ts`, the doorbell's and the recorder's edge
 * table), and a sensor event names its kind, not its cap. So the table here is
 * DERIVED: event kind → cap (`EVENT_KIND_BY_CAP`) → that cap's active field.
 * Only kinds whose taxonomy category is `sensor` take part — a switch has an
 * `on` boolean too, but "it triggers / it clears" is not a sentence about a
 * light, and offering it there would be a knob with a misleading label.
 * `presence` is a WORD (`home` / `not_home` / a zone), not a boolean, and is
 * absent from the source table, so it is absent here.
 *
 * `undefined` = never guessed: a kind with no raise (a doorbell press, a
 * button, a cover), or a slice whose field is missing or not a boolean. The
 * engine then does NOT filter — a flood alert must not go silent because one
 * read came back unreadable (the same stance as the alarm's `sensorEdgeOf`).
 *
 * A LOCK RAISES ON A WORD (planning#1683). Its level is `state`, not a boolean,
 * so {@link NC_SENSOR_RAISED_WORDS_BY_KIND} names the word that is an opening
 * (`unlocked`) and the one that is a lock (`locked`). Everything else a lock can
 * say - `locking`, `unlocking`, `jammed`, `door-open`, a word this build does not
 * know, a slice nobody could read - is `'neither'`,
 * and `'neither'` is REFUSED by a rule that names an edge. That is the opposite
 * of the stance above, on purpose: a missed flood is a flood, while "the door
 * was opened" sent for a bolt that jammed is a false statement about who came
 * in. A rule that names no edge still hears every word, as before.
 *
 * `door-open` is the DOOR's word, not the bolt's (D1308): a linked contact wrote it,
 * and the bolt did not move because of it. Whether the bolt moved while the door
 * reads open is `lockBoltWordOf`'s, and takes the slice before this one to tell.
 *
 * Pure, RN-safe: the viewer imports the support rule from here.
 */

import { EVENT_KIND_BY_CAP } from '../capabilities/sensor-event-kinds.js'
import { SOURCE_CAP_ACTIVE_FIELD } from '../catalogs/sensor-active-state.js'

/**
 * Control caps that still have a raise and a clear an operator names: an
 * appliance cycle raises when it STARTS and clears when it FINISHES. Kept out
 * of `SOURCE_CAP_ACTIVE_FIELD` on purpose — that table also makes a device a
 * camera-sensor / recorder-trigger source, and a dishwasher is neither.
 */
const CYCLE_RAISED_FIELD_BY_CAP: Readonly<Record<string, string>> = {
  'running-state': 'running',
}

/** Event kind → the boolean field of its cap slice that means "raised". */
export const NC_SENSOR_RAISED_FIELD_BY_KIND: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(
    Object.entries(EVENT_KIND_BY_CAP).flatMap(([capName, descriptor]) => {
      const cycleField = CYCLE_RAISED_FIELD_BY_CAP[capName]
      if (cycleField !== undefined) return [[descriptor.kind, cycleField]]
      const field = SOURCE_CAP_ACTIVE_FIELD[capName]
      if (field === undefined || descriptor.category !== 'sensor') return []
      return [[descriptor.kind, field]]
    }),
  ),
)

/** The words of a state control's slice field that are a raise, and those that are a clear. */
export interface NcSensorRaisedWords {
  readonly field: string
  readonly raised: readonly string[]
  readonly cleared: readonly string[]
}

/** Event kind → the words that mean "raised" / "cleared", for a kind whose level is a word. */
export const NC_SENSOR_RAISED_WORDS_BY_KIND: Readonly<Record<string, NcSensorRaisedWords>> =
  Object.freeze({
    lock: { field: 'state', raised: ['unlocked'], cleared: ['locked'] },
  })

/** The sensor kinds `sensorTransition` means something for. */
export const NC_SENSOR_TRANSITION_KINDS: readonly string[] = Object.freeze([
  ...Object.keys(NC_SENSOR_RAISED_FIELD_BY_KIND),
  ...Object.keys(NC_SENSOR_RAISED_WORDS_BY_KIND),
])

/**
 * Which way one sensor event moved: `true` raised, `false` cleared, `'neither'` = the kind
 * has a raise and this event is not one (a lock in motion or jammed, or a second edge of an
 * opening already told). A rule that names an edge refuses `'neither'`.
 */
export type NcSensorRaised = boolean | 'neither'

function normaliseKind(kind: string): string {
  return kind.trim().toLowerCase()
}

function fieldOf(value: Readonly<Record<string, unknown>>, field: string): unknown {
  return Object.entries(value).find(([key]) => key === field)?.[1]
}

function raisedByWord(words: NcSensorRaisedWords, word: unknown): NcSensorRaised {
  if (typeof word !== 'string') return 'neither'
  if (words.raised.includes(word)) return true
  return words.cleared.includes(word) ? false : 'neither'
}

/**
 * true = the sensor is raised (water, smoke, open, tampered, unlocked…), false = it
 * cleared, `'neither'` = a lock word that is no edge (see the header), undefined = this
 * kind has no raise or a boolean slice cannot say.
 */
export function sensorRaisedOf(
  kind: string,
  value: Readonly<Record<string, unknown>> | null,
): NcSensorRaised | undefined {
  const key = normaliseKind(kind)
  const words = NC_SENSOR_RAISED_WORDS_BY_KIND[key]
  if (words !== undefined) {
    return raisedByWord(words, value === null ? undefined : fieldOf(value, words.field))
  }
  if (value === null) return undefined
  const field = NC_SENSOR_RAISED_FIELD_BY_KIND[key]
  if (field === undefined) return undefined
  const raw = fieldOf(value, field)
  return typeof raw === 'boolean' ? raw : undefined
}

/**
 * THE SUPPORT RULE, shared by both editors: "Notify when" is offered only when
 * the rule names at least one sensor kind and EVERY kind it names has a raise.
 * A mixed rule (flood + doorbell) would hear "only when it clears" as "never
 * for the doorbell" in the operator's head while the engine lets the doorbell
 * through — so the choice is not offered, and an editor prunes it on save.
 */
export function sensorTransitionOffered(sensorKinds: readonly string[] | undefined): boolean {
  if (sensorKinds === undefined || sensorKinds.length === 0) return false
  return sensorKinds.every((kind) => NC_SENSOR_TRANSITION_KINDS.includes(normaliseKind(kind)))
}

/**
 * Do the chosen kinds read as a lock? Both editors then name the choices "opens" / "locks"
 * instead of "starts" / "finishes": nobody says a lock starts. A mixed rule (lock + contact)
 * keeps the generic words, and the per-kind meanings say what they are for each.
 */
export function sensorTransitionReadsAsLock(sensorKinds: readonly string[] | undefined): boolean {
  if (sensorKinds === undefined || sensorKinds.length === 0) return false
  return sensorKinds.every((kind) => normaliseKind(kind) === 'lock')
}

/** What an editor tells the operator when it is about to prune the choice. */
export const NC_SENSOR_TRANSITION_UNSUPPORTED_REASON =
  'Only a sensor that raises and clears (water, smoke, gas, CO, vibration, tamper, motion, contact), a lock (opened / locked) or an appliance cycle (started / finished) can fire on one edge. Pick only such sensor kinds, or the rule fires on every change.'
