/**
 * The inputs of a HomeKit Television: which of a media player's sources are
 * inputs, and the identifier each one keeps for good.
 *
 * HomeKit addresses an input by a number the accessory chose, and a controller
 * remembers the operator's name, order and hidden choice against it. So the
 * number must not move when a source is added, removed or re-ordered: it is
 * stored beside the name in the export entry and never reused. The operator's
 * own ConfiguredName and visibility, set in the Home app, live there too.
 */
import type { MediaSourceInfo, MediaSourceKind } from '@dominevo/types'

/** HAP allows at most this many Input Source services on one Television. */
export const MAX_TELEVISION_INPUTS = 90

/** What the export entry remembers about one source. */
export interface TelevisionInputRecord {
  /** The identifier HomeKit knows the input by; assigned once, never reused. */
  readonly identifier: number
  /** The name the operator gave it in the Home app. */
  readonly configuredName?: string
  /** Hidden by the operator in the Home app. */
  readonly hidden?: boolean
}

/** The persisted television state of one export entry, keyed by source name. */
export interface TelevisionSettings {
  readonly inputs: Readonly<Record<string, TelevisionInputRecord>>
}

/** The slice of a status the inputs are derived from. */
export interface TelevisionSourceFacts {
  readonly sources: readonly MediaSourceInfo[]
}

/** The `InputSourceType` characteristic key each source kind is published as. */
export type TelevisionInputType = 'TUNER' | 'APPLICATION' | 'HDMI'

const INPUT_TYPE_BY_KIND: Readonly<Record<MediaSourceKind, TelevisionInputType>> = {
  channel: 'TUNER',
  app: 'APPLICATION',
  input: 'HDMI',
}

/** What HomeKit is told a source is: a tuner, an application or an HDMI input. */
export function inputTypeOf(kind: MediaSourceKind): TelevisionInputType {
  return INPUT_TYPE_BY_KIND[kind]
}

/** The `InputDeviceType` characteristic key each input type is published as. */
export type TelevisionInputDeviceType = 'TUNER' | 'OTHER'

const DEVICE_TYPE_BY_INPUT_TYPE: Readonly<
  Record<TelevisionInputType, TelevisionInputDeviceType>
> = {
  TUNER: 'TUNER',
  APPLICATION: 'OTHER',
  HDMI: 'OTHER',
}

/** The device an input stands for: a tuner for a channel, otherwise unspecified. */
export function inputDeviceTypeOf(type: TelevisionInputType): TelevisionInputDeviceType {
  return DEVICE_TYPE_BY_INPUT_TYPE[type]
}

/** One input as the accessory publishes it. */
export interface PlannedInput {
  readonly name: string
  readonly identifier: number
  readonly configuredName: string
  readonly hidden: boolean
}

export interface InputPlan {
  readonly inputs: readonly PlannedInput[]
  /** The settings to persist: the stored ones plus every identifier this plan assigned. */
  readonly settings: TelevisionSettings
  /** Whether `settings` differs from what was stored (an identifier was assigned). */
  readonly changed: boolean
}

/**
 * Every declared source of the player (channels, apps and inputs), in declared
 * order, once each by name, up to what HAP allows. What a source IS (`kind`)
 * only picks the input type it is drawn with; how it is reached is the
 * player's and never reaches the accessory.
 */
export function inputSourcesOf(facts: TelevisionSourceFacts): readonly string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const { name } of facts.sources) {
    if (name.length === 0 || seen.has(name)) continue
    seen.add(name)
    out.push(name)
  }
  return out.slice(0, MAX_TELEVISION_INPUTS)
}

/** The input type of each source name of a status. */
export function inputTypesOf(
  facts: TelevisionSourceFacts,
): ReadonlyMap<string, TelevisionInputType> {
  return new Map(facts.sources.map((source) => [source.name, inputTypeOf(source.kind)]))
}

/** Give every source its identifier (kept when stored, the next free one otherwise). */
export function planInputs(
  sources: readonly string[],
  stored: TelevisionSettings | undefined,
): InputPlan {
  const records: Record<string, TelevisionInputRecord> = { ...(stored?.inputs ?? {}) }
  let next = Math.max(0, ...Object.values(records).map((record) => record.identifier)) + 1
  let changed = false
  const inputs: PlannedInput[] = []
  for (const name of sources) {
    let record = records[name]
    if (record === undefined) {
      record = { identifier: next }
      next += 1
      records[name] = record
      changed = true
    }
    inputs.push({
      name,
      identifier: record.identifier,
      configuredName: record.configuredName ?? name,
      hidden: record.hidden === true,
    })
  }
  return { inputs, settings: { inputs: records }, changed }
}

/** The settings with one input's operator choice replaced. */
export function withInputChoice(
  settings: TelevisionSettings,
  name: string,
  choice: { readonly configuredName?: string; readonly hidden?: boolean },
): TelevisionSettings {
  const current = settings.inputs[name]
  if (current === undefined) return settings
  return { inputs: { ...settings.inputs, [name]: { ...current, ...choice } } }
}
