/**
 * THE LEVEL A SENSOR IS AT RIGHT NOW — the generic reader behind the dwell
 * ("open too long", planning#1145).
 *
 * `sensorRaisedOf` (`sensor-raised.ts`) answers "which way did THIS event move"
 * for the boolean kinds. A dwell has to answer a different question, from a
 * slice read at an arbitrary moment: "is it raised NOW?". And it has to answer
 * it for the two controls whose raise is a WORD, not a boolean: a cover is
 * raised while it is anything but `closed`, a lock while it is anything but
 * `locked` (the same secure words as `alarm/alarm-openings.ts`). A lock's word is
 * its BOLT's: an open door on a thrown bolt is not a lock left open (D1308).
 *
 * `undefined` is never guessed (D49, D393): a missing field, a field of the
 * wrong type, a null slice, a kind with no level, or a provider's cold
 * placeholder (`lastChangedAt === 0`) is UNKNOWN, and an unknown reading
 * neither starts a hold nor ends one.
 *
 * Pure, RN-safe.
 */

import { EVENT_KIND_BY_CAP } from '../capabilities/sensor-event-kinds.js'
import { SOURCE_CAP_CHANGED_AT_FIELD } from '../catalogs/sensor-active-state.js'
import { isKnownChangeTime } from '../device/level-change-stamp.js'
import { lockBoltWordOf } from './lock-bolt.js'
import { NC_SENSOR_RAISED_FIELD_BY_KIND } from './sensor-raised.js'

/** The word a state control rests at; any other word means "not at rest". */
const SECURE_WORD_BY_KIND: Readonly<Record<string, string>> = Object.freeze({
  cover: 'closed',
  lock: 'locked',
})

/** Every kind {@link sensorLevelOf} can answer for. */
export const NC_SENSOR_LEVEL_KINDS: readonly string[] = Object.freeze([
  ...Object.keys(NC_SENSOR_RAISED_FIELD_BY_KIND),
  ...Object.keys(SECURE_WORD_BY_KIND),
])

/** Event kind → the cap whose runtime slice carries it. */
const CAP_BY_KIND: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(
    Object.entries(EVENT_KIND_BY_CAP).map(([capName, descriptor]) => [descriptor.kind, capName]),
  ),
)

function normaliseKind(kind: string): string {
  return kind.trim().toLowerCase()
}

function fieldOf(slice: Readonly<Record<string, unknown>>, field: string): unknown {
  return Object.entries(slice).find(([key]) => key === field)?.[1]
}

/** The cap whose slice a level-bearing kind is read from; `undefined` for any other kind. */
export function sensorLevelCapOf(kind: string): string | undefined {
  const key = normaliseKind(kind)
  return NC_SENSOR_LEVEL_KINDS.includes(key) ? CAP_BY_KIND[key] : undefined
}

/** A provider's cold placeholder: nobody has read the device yet. */
function isPlaceholder(slice: Readonly<Record<string, unknown>>): boolean {
  return fieldOf(slice, 'lastChangedAt') === 0
}

/**
 * When the slice says the level last changed (epoch ms), or `undefined` when it
 * cannot say (no such field, a placeholder or unknown time, a non-number). Uses the cap's
 * own timestamp field — motion rises on `lastDetectedAt`.
 */
export function sensorChangedAtOf(
  kind: string,
  slice: Readonly<Record<string, unknown>> | null,
): number | undefined {
  if (slice === null) return undefined
  const cap = sensorLevelCapOf(kind)
  if (cap === undefined) return undefined
  const raw = fieldOf(slice, SOURCE_CAP_CHANGED_AT_FIELD[cap] ?? 'lastChangedAt')
  return isKnownChangeTime(raw) ? raw : undefined
}

/**
 * true = raised now, false = at rest, undefined = unknown (inert: it neither
 * starts a hold nor ends one).
 */
export function sensorLevelOf(
  kind: string,
  slice: Readonly<Record<string, unknown>> | null,
): boolean | undefined {
  if (slice === null) return undefined
  const key = normaliseKind(kind)
  if (!NC_SENSOR_LEVEL_KINDS.includes(key)) return undefined
  if (isPlaceholder(slice)) return undefined
  const secure = SECURE_WORD_BY_KIND[key]
  if (secure !== undefined) {
    const word = key === 'lock' ? lockBoltWordOf(slice) : fieldOf(slice, 'state')
    return typeof word === 'string' && word.length > 0 ? word !== secure : undefined
  }
  const field = NC_SENSOR_RAISED_FIELD_BY_KIND[key]
  if (field === undefined) return undefined
  const raw = fieldOf(slice, field)
  return typeof raw === 'boolean' ? raw : undefined
}

/**
 * THE SUPPORT RULE of the dwell, shared by the save guard and the editors: the
 * rule must name at least one sensor kind, and EVERY kind it names must have a
 * level. A mixed rule (contact + doorbell) would hold nothing for the doorbell.
 */
export function sensorDwellOffered(sensorKinds: readonly string[] | undefined): boolean {
  if (sensorKinds === undefined || sensorKinds.length === 0) return false
  return sensorKinds.every((kind) => NC_SENSOR_LEVEL_KINDS.includes(normaliseKind(kind)))
}
