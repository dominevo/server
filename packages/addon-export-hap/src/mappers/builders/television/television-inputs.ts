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
  readonly availableSources: readonly string[]
  readonly declaredSources?: readonly { readonly name: string; readonly kind: string }[] | undefined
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
 * The sources that are INPUTS. A remote's declared `digits` source is a channel
 * number, not an input, and an `ir` source is a one-shot key; only a `sequence`
 * source (a press sequence that lands on the input) is one. A player whose
 * sources are its own (no declaration) offers all of them.
 */
export function inputSourcesOf(facts: TelevisionSourceFacts): readonly string[] {
  const declared = new Map(
    (facts.declaredSources ?? []).map((source) => [source.name, source.kind]),
  )
  const seen = new Set<string>()
  const out: string[] = []
  for (const name of facts.availableSources) {
    if (name.length === 0 || seen.has(name)) continue
    seen.add(name)
    const kind = declared.get(name)
    if (kind !== undefined && kind !== 'sequence') continue
    out.push(name)
  }
  return out.slice(0, MAX_TELEVISION_INPUTS)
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
