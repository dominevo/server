/**
 * nc-rule-conditions — the rule editor's condition section beyond cameras and classes: the zones the
 * subject was in, who it is (identities, plates), what it is not (classes, zones, people excluded) and how
 * sure / important / long-lasting it must be. Pure: the draft, how it reads from a stored rule, whether it
 * changed, and the `conditions` it writes. A key the editor does not own (occupancy, device state, system
 * events, crossing, …) rides through untouched, because a patch that names `conditions` replaces it whole.
 *
 * An item is included OR excluded, never both: choosing it on one side takes it off the other.
 */
import { z } from 'zod'
import type { NcViewerRule } from './nc-model.js'

export type NcConditions = NcViewerRule['conditions']
export type NcPlateMatcherValue = NonNullable<NcConditions['plates']>

export const PLATE_DISTANCES: readonly number[] = [0, 1, 2, 3]
export const DEFAULT_PLATE_DISTANCE = 1
/** Chips for a 0..1 bar, in percent; `undefined` (any) is its own chip. */
export const QUALITY_CHOICES: readonly number[] = [0.5, 0.7, 0.85, 0.95]
export const DWELL_CHOICES: readonly number[] = [2, 5, 10, 30, 60]

export interface ConditionsDraft {
  readonly zones: readonly string[]
  readonly zonesExclude: readonly string[]
  readonly identities: readonly string[]
  readonly identitiesExclude: readonly string[]
  readonly classesExclude: readonly string[]
  /** `true` = only vehicles with a readable plate (with the texts below, when given). */
  readonly platesOn: boolean
  /** Comma-separated plate texts or gallery vehicle names; empty with `platesOn` = any plate. */
  readonly plateValues: string
  readonly plateDistance: number
  readonly minConfidence: number | undefined
  readonly minImportance: number | undefined
  readonly minDwellSeconds: number | undefined
}

export const EMPTY_CONDITIONS: ConditionsDraft = {
  zones: [],
  zonesExclude: [],
  identities: [],
  identitiesExclude: [],
  classesExclude: [],
  platesOn: false,
  plateValues: '',
  plateDistance: DEFAULT_PLATE_DISTANCE,
  minConfidence: undefined,
  minImportance: undefined,
  minDwellSeconds: undefined,
}

export function conditionsFromRule(c: NcConditions): ConditionsDraft {
  return {
    zones: c.zones?.ids ?? [],
    zonesExclude: c.zonesExclude ?? [],
    identities: c.identities ?? [],
    identitiesExclude: c.identitiesExclude ?? [],
    classesExclude: c.classesExclude ?? [],
    platesOn: c.plates !== undefined,
    plateValues: (c.plates?.values ?? []).join(', '),
    plateDistance: c.plates?.maxDistance ?? DEFAULT_PLATE_DISTANCE,
    minConfidence: c.minConfidence,
    minImportance: c.minImportance,
    minDwellSeconds: c.minDwellSeconds,
  }
}

/** The plate texts of a comma-separated field, trimmed, blanks dropped. */
export function parsePlateValues(text: string): readonly string[] {
  return text
    .split(',')
    .map((v) => v.trim())
    .filter((v) => v !== '')
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x))
}

export function areConditionsDirty(draft: ConditionsDraft, saved: ConditionsDraft): boolean {
  return (
    !sameSet(draft.zones, saved.zones) ||
    !sameSet(draft.zonesExclude, saved.zonesExclude) ||
    !sameSet(draft.identities, saved.identities) ||
    !sameSet(draft.identitiesExclude, saved.identitiesExclude) ||
    !sameSet(draft.classesExclude, saved.classesExclude) ||
    draft.platesOn !== saved.platesOn ||
    (draft.platesOn &&
      (parsePlateValues(draft.plateValues).join('\n') !==
        parsePlateValues(saved.plateValues).join('\n') ||
        draft.plateDistance !== saved.plateDistance)) ||
    draft.minConfidence !== saved.minConfidence ||
    draft.minImportance !== saved.minImportance ||
    draft.minDwellSeconds !== saved.minDwellSeconds
  )
}

export type ConditionsSide = 'include' | 'exclude'
export type ConditionsAxis = 'zones' | 'identities' | 'classes'

/** Put `id` on one side of an axis (or off it when already there); it leaves the other side. */
export function toggleScoped(
  draft: ConditionsDraft,
  axis: ConditionsAxis,
  side: ConditionsSide,
  id: string,
): ConditionsDraft {
  const keys = {
    zones: ['zones', 'zonesExclude'],
    identities: ['identities', 'identitiesExclude'],
    classes: [null, 'classesExclude'],
  } as const
  const [inc, exc] = keys[axis]
  const flip = (list: readonly string[]): readonly string[] =>
    list.includes(id) ? list.filter((x) => x !== id) : [...list, id]
  const without = (list: readonly string[]): readonly string[] => list.filter((x) => x !== id)
  if (side === 'include') {
    if (inc === null) return draft
    return {
      ...draft,
      [inc]: flip(draft[inc]),
      ...(exc === null ? {} : { [exc]: without(draft[exc]) }),
    }
  }
  if (exc === null) return draft
  return {
    ...draft,
    [exc]: flip(draft[exc]),
    ...(inc === null ? {} : { [inc]: without(draft[inc]) }),
  }
}

/** Owned keys, dropped from the stored conditions before the draft's are laid over them. */
const OWNED: readonly (keyof NcConditions)[] = [
  'zones',
  'zonesExclude',
  'identities',
  'identitiesExclude',
  'classesExclude',
  'plates',
  'minConfidence',
  'minImportance',
  'minDwellSeconds',
]

/** What the draft writes into `conditions`: only non-empty keys, so an absent key keeps meaning "all". */
export function conditionsFromDraft(draft: ConditionsDraft): NcConditions {
  const plateValues = parsePlateValues(draft.plateValues)
  return {
    ...(draft.zones.length > 0 ? { zones: { ids: [...draft.zones] } } : {}),
    ...(draft.zonesExclude.length > 0 ? { zonesExclude: [...draft.zonesExclude] } : {}),
    ...(draft.identities.length > 0 ? { identities: [...draft.identities] } : {}),
    ...(draft.identitiesExclude.length > 0
      ? { identitiesExclude: [...draft.identitiesExclude] }
      : {}),
    ...(draft.classesExclude.length > 0 ? { classesExclude: [...draft.classesExclude] } : {}),
    ...(draft.platesOn
      ? { plates: { values: [...plateValues], maxDistance: draft.plateDistance } }
      : {}),
    ...(draft.minConfidence !== undefined ? { minConfidence: draft.minConfidence } : {}),
    ...(draft.minImportance !== undefined ? { minImportance: draft.minImportance } : {}),
    ...(draft.minDwellSeconds !== undefined ? { minDwellSeconds: draft.minDwellSeconds } : {}),
  }
}

/** The stored conditions with the owned keys replaced by the draft's. */
export function mergeConditions(base: NcConditions, draft: ConditionsDraft): NcConditions {
  const kept: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(base)) {
    if (!OWNED.some((owned) => owned === key)) kept[key] = value
  }
  return { ...kept, ...conditionsFromDraft(draft) }
}

// ── What the hub lists to choose from ──────────────────────────────────────

export interface NcChoice {
  readonly id: string
  readonly name: string
}

const ChoiceRowsSchema = z.array(z.object({ id: z.string().min(1), name: z.string().optional() }))

/** `zones.listZones` / `faceGallery.listIdentities` rows as choices; a malformed answer yields none. */
export function choicesFrom(raw: unknown): readonly NcChoice[] {
  const parsed = ChoiceRowsSchema.safeParse(raw)
  if (!parsed.success) return []
  const seen = new Set<string>()
  const out: NcChoice[] = []
  for (const row of parsed.data) {
    if (seen.has(row.id)) continue
    seen.add(row.id)
    const name = row.name?.trim() ?? ''
    out.push({ id: row.id, name: name === '' ? row.id : name })
  }
  return out
}

/** Union of several lists, the first name winning on a repeated id. */
export function mergeChoices(lists: readonly (readonly NcChoice[])[]): readonly NcChoice[] {
  const seen = new Set<string>()
  const out: NcChoice[] = []
  for (const list of lists) {
    for (const c of list) {
      if (seen.has(c.id)) continue
      seen.add(c.id)
      out.push(c)
    }
  }
  return out
}
