/**
 * "Off again when the source ends" (planning#1826): while a device is held on by an "on for" step,
 * whether the two-state reading that started it still says so.
 *
 * A source is a field of a device that is true or false (motion, a door contact, presence, a
 * switch) and a trigger that fires when it takes one of the two. While it still reads that value
 * the wait does not run; once every source of the automation reads the other one, the wait runs,
 * and a source that takes the value again starts it over. The rules of the wait are the ones of
 * an area (`area-presence.ts`): a source that is offline or cannot be read is unknown, never at
 * rest, and unknown ends the hold after {@link AREA_UNREAD_LIMIT_MS}.
 */
import { type AreaPresenceDeps, type AreaReading, HoldWatch } from './area-presence.js'

/** One two-state reading a hold waits on: the field, and the value that started the hold. */
export interface WatchedSource {
  readonly deviceId: number
  readonly cap: string
  readonly fieldPath: string
  /** The value the trigger fires on. The other one is the source at rest. */
  readonly active: boolean
}

/** What a trigger must show to be judged: a leaf of an automation and a source of a link both do. */
export interface SourceCandidate {
  readonly kind: string
  readonly deviceId?: number | undefined
  readonly cap?: string | undefined
  readonly fieldPath?: string | undefined
  readonly becomes?: string | number | boolean | undefined
  readonly operator?: string | undefined
}

/**
 * The two-state reading a trigger fires on, or null when it is not one: another kind of trigger,
 * a threshold or a range, a value that is a text or a number, or any change at all.
 */
export function twoStateSourceOf(candidate: SourceCandidate): WatchedSource | null {
  const { kind, deviceId, cap, fieldPath, becomes, operator } = candidate
  if (kind !== 'device-becomes' || operator !== undefined || typeof becomes !== 'boolean') {
    return null
  }
  if (deviceId === undefined || cap === undefined || fieldPath === undefined) return null
  return { deviceId, cap, fieldPath, active: becomes }
}

/** Every trigger is a two-state reading, and there is one: only then can "the source ended" be told. */
export function allTwoStateSources(candidates: readonly SourceCandidate[]): boolean {
  return candidates.length > 0 && candidates.every((c) => twoStateSourceOf(c) !== null)
}

/** Why "off when the source ends" is refused on a trigger that has no way back. */
export const SOURCE_ENDS_NEEDS_TWO_STATE =
  'turning off "when the source ends" needs every trigger to be a device value that becomes true or false (motion, a door, presence, a switch): another trigger never ends'

/** What a field read says about a source; `now` stands for the moment it was read. */
export function sourceReadingOf(source: WatchedSource, value: unknown, now: number): AreaReading {
  if (typeof value !== 'boolean') return { kind: 'unknown' }
  return { kind: value === source.active ? 'occupied' : 'empty', ts: now, mayBeRebuilt: false }
}

function keyOf({ deviceId, cap, fieldPath, active }: WatchedSource): string {
  return JSON.stringify([deviceId, cap, fieldPath, active])
}

export type SourceRestDeps<H> = AreaPresenceDeps<H, WatchedSource>

/** The holds that end when their sources are back at rest. */
export class SourceRest<H> extends HoldWatch<H, WatchedSource> {
  constructor(deps: SourceRestDeps<H>) {
    super({ ...deps, keyOf })
  }

  /** Is a hold waiting on a reading of this device? */
  reads(deviceId: number): boolean {
    return this.watched().some((source) => source.deviceId === deviceId)
  }
}
