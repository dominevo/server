/**
 * rule-kind-nav — every rule is ONE kind, listed and created as that kind.
 *
 * The operator: "le rules devono essere specifiche per il tipo, occupancy
 * detection etc, sul viewer sembra che adesso sia tutto mischiato". The list
 * used the shared SECTIONS (where a sensor rule sits under detection), and the
 * editor derived the kind live, so authoring a sound condition on a detection
 * rule turned it into a sound rule mid-edit. Here the KIND is the unit: the
 * strip filters by `ruleKindOf`, a new rule picks its kind first, and an editor
 * never offers another kind's discriminator — changing kind means a new rule.
 */
import {
  NC_RULE_KIND_SPECS,
  isSystemRuleKind,
  kindsForDiscriminator,
  ruleSeedForSection,
} from '@dominevo/types/client'
import type { NcRuleKind, NcRuleSeed } from '@dominevo/types'
import type { NcConditions, NcDelivery } from './nc-wire.js'

/**
 * The kinds the viewer lists, in strip order — exactly the shared `NcRuleKind`s
 * (D637). A system rule is one of three families (`device-events`, `system`,
 * `alarm`), or `mixed`: a stored rule whose kinds span families, which keeps
 * firing but is read-only and never offered for creation. The viewer-only
 * `battery` section (D636) is gone: batteries are device events, on the hub.
 */
export const NC_VIEWER_KIND_ORDER: readonly NcRuleKind[] = [
  'detection',
  'sensor',
  'sound',
  'occupancy',
  'device-events',
  'system',
  'alarm',
  'mixed',
]

export type NcKindFilter = 'all' | NcRuleKind

/** Kinds only an admin authors: every system rule narrates the hub itself. */
function adminOnly(kind: NcRuleKind): boolean {
  return isSystemRuleKind(kind)
}

const KIND_PREFIX = 'v2.nc.rules.kind'

export function kindLabelKey(kind: NcKindFilter): string {
  return `${KIND_PREFIX}.${kind}`
}

export function parseKind(value: string | undefined): NcRuleKind | undefined {
  return NC_VIEWER_KIND_ORDER.find((kind) => kind === value)
}

/**
 * What "New rule" may open as. `mixed` never — it is derived from a stored
 * rule, not authored. A system family narrates the hub itself; only an admin
 * authors one.
 */
export function creatableKinds(isAdmin: boolean): readonly NcRuleKind[] {
  return NC_VIEWER_KIND_ORDER.filter((kind) => kind !== 'mixed' && (isAdmin || !adminOnly(kind)))
}

/**
 * What a new rule of this kind opens on — the shared seeds, plus sensor. A
 * family opens with its own kinds seeded, so it is never authored empty (an
 * empty system rule classifies `mixed`). A DETECTION rule opens on the
 * pipeline source (operator, 2026-10-01): the camera's own onboard events are
 * the exception an operator opts into from the Advanced section.
 */
/** The detection source a new detection rule is seeded on. */
export const DETECTION_SEED_SOURCE = 'pipeline'

/** The triggers the detection seed's source belongs to. */
const DETECTION_DELIVERIES: readonly NcDelivery[] = ['immediate', 'track-end']

/** What a trigger change writes: the delivery, and the conditions it leaves. */
export interface NcDeliveryChange {
  readonly delivery: NcDelivery
  readonly conditions: NcConditions
}

/**
 * A trigger change. The detection seed's `source: 'pipeline'` belongs to the
 * DETECTION triggers only: moving onto any other drops it (a sensor event is
 * never a pipeline detection, so the default would silence the rule). A
 * source the operator chose themselves is not the default and is kept.
 */
export function withDeliveryChange(
  form: { readonly conditions: NcConditions },
  delivery: NcDelivery,
): NcDeliveryChange {
  const { source, ...rest } = form.conditions
  const dropsDefault = source === DETECTION_SEED_SOURCE && !DETECTION_DELIVERIES.includes(delivery)
  return { delivery, conditions: dropsDefault ? rest : form.conditions }
}

export function seedForKind(kind: NcRuleKind): NcRuleSeed {
  switch (kind) {
    case 'sensor':
      return { delivery: 'device-event', conditions: {} }
    case 'sound':
      return ruleSeedForSection('audio')
    case 'occupancy':
      return ruleSeedForSection('occupancy')
    case 'device-events':
    case 'system':
    case 'alarm':
      return ruleSeedForSection(kind)
    case 'detection': {
      const seed = ruleSeedForSection('detection')
      return { ...seed, conditions: { ...seed.conditions, source: DETECTION_SEED_SOURCE } }
    }
    case 'mixed':
      // Unreachable through `creatableKinds`, which never offers it.
      throw new Error('a mixed rule cannot be created')
  }
}

/**
 * Would offering this condition let the rule become ANOTHER kind?
 *
 * A discriminator is shared by a GROUP of kinds — `systemEvent` makes all
 * three families and `mixed` — so the question is "is this kind one of the
 * kinds it makes", never "is this kind THE kind it makes".
 */
export function isKindLockedOut(kind: NcRuleKind, conditionId: string): boolean {
  const discriminator = NC_RULE_KIND_SPECS.find(
    (spec) => spec.discriminator !== undefined && spec.discriminator === conditionId,
  )?.discriminator
  if (discriminator === undefined) return false
  return !kindsForDiscriminator(discriminator).includes(kind)
}
