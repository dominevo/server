/**
 * Small pure tools the staged drafts share: the deterministic shortlist, the
 * option lists a stage offers, and readers that turn a model answer into a
 * value of a known type without a cast.
 */
import { isRecord } from '../draft-json.js'
import type { DraftSite, JsonSchema, SliceCap, SliceDevice } from '../draft-types.js'
import { buildVocabularySlice, sliceCapOf } from '../vocabulary-slice.js'

/** At most this many devices are ever offered to the model as a choice. */
export const SHORTLIST_MAX = 20
/** A description that names few devices still gets this many to choose from. */
const SHORTLIST_MIN = 6
const UNBOUNDED_LINES = 100_000

/**
 * The devices a description is about, best match first, at most
 * {@link SHORTLIST_MAX}. The same (site, description) always gives the same
 * list: scoring is the vocabulary slice's (EN + IT names, rooms, types, cap
 * nouns, field labels, action phrases), ties break by device id, and a short
 * list is padded from the rest of the site in id order.
 */
export function shortlistDevices(
  site: DraftSite,
  description: string,
  /** Device types that are always on offer (a rule about cameras must see every camera), within the cap. */
  alwaysTypes: readonly string[] = [],
): readonly SliceDevice[] {
  const slice = buildVocabularySlice(site, description, { maxLines: UNBOUNDED_LINES })
  const picked = slice.devices.slice(0, SHORTLIST_MAX)
  const unscored = (d: DraftSite['devices'][number]): SliceDevice => ({
    id: d.id,
    name: d.name,
    type: d.type,
    room: d.room,
    addonId: d.addonId,
    stableId: d.stableId,
    caps: d.caps.filter((c) => sliceCapOf(c) !== null),
    zones: d.zones ?? [],
    score: 0,
  })
  const restInIdOrder = (taken: ReadonlySet<number>): DraftSite['devices'] =>
    site.devices.filter((d) => !taken.has(d.id)).toSorted((a, b) => a.id - b.id)
  const takenOf = (list: readonly SliceDevice[]): Set<number> => new Set(list.map((d) => d.id))
  const always = restInIdOrder(takenOf(picked))
    .filter((d) => alwaysTypes.includes(d.type))
    .slice(0, Math.max(0, SHORTLIST_MAX - picked.length))
    .map(unscored)
  const withAlways = [...picked, ...always]
  if (withAlways.length >= SHORTLIST_MIN) return withAlways
  const padding = restInIdOrder(takenOf(withAlways))
    .slice(0, SHORTLIST_MIN - withAlways.length)
    .map(unscored)
  return [...withAlways, ...padding]
}

export function deviceLine(d: SliceDevice): string {
  const zones = d.zones.length === 0 ? '' : ` zones=${d.zones.join('|')}`
  return `D${d.id} "${d.name}" ${d.type} @${d.room ?? '-'} caps=${d.caps.join(',')}${zones}`
}

/** The caps (in slice form) a device list serves, each once, in name order. */
export function capsOfDevices(devices: readonly SliceDevice[]): readonly SliceCap[] {
  const names = [...new Set(devices.flatMap((d) => d.caps))].toSorted()
  return names.flatMap((n) => {
    const cap = sliceCapOf(n)
    return cap === null ? [] : [cap]
  })
}

export interface FieldOption {
  readonly key: string
  readonly cap: string
  readonly path: string
  readonly kind: 'boolean' | 'number' | 'enum' | 'value'
  readonly values: readonly string[]
  readonly label: string
}

/** Every state field of the caps, as `cap.path` choices. */
export function fieldOptionsOf(caps: readonly SliceCap[]): readonly FieldOption[] {
  return caps.flatMap((c) =>
    c.fields.map(
      (f): FieldOption => ({
        key: `${c.cap}.${f.path}`,
        cap: c.cap,
        path: f.path,
        kind: f.kind,
        values: f.values ?? [],
        label: f.label,
      }),
    ),
  )
}

export function describeField(f: FieldOption): string {
  const what = f.kind === 'enum' ? f.values.join('|') : f.kind
  return `${f.key} (${f.label}: ${what})`
}

/** `field` of a model answer, or `undefined` when the answer is not an object. */
export function fieldOf(answer: unknown, key: string): unknown {
  return isRecord(answer) ? answer[key] : undefined
}

export function stringIn<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return allowed.find((a) => a === value)
}

export function numberIn(value: unknown, min: number, max: number): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
    ? value
    : undefined
}

export function intIn(value: unknown, min: number, max: number): number | undefined {
  const n = numberIn(value, min, max)
  return n !== undefined && Number.isInteger(n) ? n : undefined
}

export function idsIn(value: unknown, allowed: readonly number[]): readonly number[] | undefined {
  if (!Array.isArray(value)) return undefined
  const out: number[] = []
  for (const item of value) {
    const id = allowed.find((a) => a === item)
    if (id === undefined) return undefined
    out.push(id)
  }
  return out
}

/** An enum that may also be `null` — "none of these". */
export function enumOrNull(values: readonly (string | number)[]): JsonSchema {
  return { enum: [...values, null] }
}

/** The system prompt of one stage: what it fills, and that the reply is one JSON object. */
export function stageSystem(subject: string, task: string): string {
  return [
    `You fill ONE part of ${subject} from the operator's request (Italian or English).`,
    task,
    'Reply with ONE JSON object and nothing else. Choose ONLY from the options given.',
  ].join('\n')
}

export function listOrNone(values: readonly string[]): string {
  return values.length === 0 ? 'none' : values.join(', ')
}
