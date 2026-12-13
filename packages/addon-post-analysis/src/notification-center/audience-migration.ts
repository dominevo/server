/**
 * audience-migration — a rule that targets a system bucket row targets the audience that row stood
 * for (planning#1042): Admin → "Admins only"; Alarm and Regular → "Dominevo". Pure and idempotent:
 * a rule with no legacy id comes back as the very same object, so a second boot rewrites nothing.
 *
 * What does NOT move with the id is the category. A rule that was on the Alarm row now gets its
 * category per event, exactly like every other rule (`categoryOf`); only a rule that is exempt
 * from snooze by its own kind stays an alarm. Under the "Dominevo" audience a system-category event
 * reaches administrators only, which is narrower than the old Regular row for a system-event rule.
 *
 * Several legacy ids can collapse into one audience. The merged target is disabled only when EVERY
 * id it replaces was disabled: a migration never silences a target that was delivering.
 */
import { audienceTargetId, legacyAudienceTargetId } from '@dominevo/types'
import type { NcRule, NcTargetOverrides } from '@dominevo/types'

/** What a migration did to one rule, for the log line the store writes. */
export interface AudienceMigration {
  readonly rule: NcRule
  /** old target id → the audience it became, in target order. */
  readonly moves: readonly (readonly [string, string])[]
  /** Audience ids whose per-target overrides collided and were resolved. */
  readonly overrideConflicts: readonly string[]
  /** The rule is a system-event rule that now sits on the default audience (system events → admins). */
  readonly narrowsSystemEvents: boolean
}

/** The id a target is stored under after the migration: the audience, or the id unchanged. */
function migratedId(targetId: string): string {
  return legacyAudienceTargetId(targetId) ?? targetId
}

/** The merged overrides: the override of an enabled legacy target wins over a disabled one's. */
function mergedOverrides(
  overrides: NcTargetOverrides,
  disabled: ReadonlySet<string>,
): { readonly merged: NcTargetOverrides; readonly conflicts: string[] } {
  const merged: NcTargetOverrides = {}
  const rank = new Map<string, number>()
  const conflicts = new Set<string>()
  // An entry already stored under the audience id (rank 3) beats an enabled legacy one (2) beats a disabled one (1).
  for (const [id, override] of Object.entries(overrides)) {
    const to = migratedId(id)
    const score = to === id ? 3 : disabled.has(id) ? 1 : 2
    const held = rank.get(to)
    if (held !== undefined) conflicts.add(to)
    if (held === undefined || score > held) {
      merged[to] = override
      rank.set(to, score)
    }
  }
  return { merged, conflicts: [...conflicts] }
}

export function migrateAudienceTargets(rule: NcRule): AudienceMigration | null {
  const legacy = rule.targets.filter((t) => migratedId(t.targetId) !== t.targetId)
  const touched =
    legacy.length > 0 ||
    rule.disabledTargetIds.some((id) => migratedId(id) !== id) ||
    Object.keys(rule.targetOverrides ?? {}).some((id) => migratedId(id) !== id)
  if (!touched) return null
  const off = new Set(rule.disabledTargetIds)
  // Per migrated id: was every target that maps onto it disabled?
  const allOff = new Map<string, boolean>()
  for (const target of rule.targets) {
    const to = migratedId(target.targetId)
    allOff.set(to, (allOff.get(to) ?? true) && off.has(target.targetId))
  }
  const seen = new Set<string>()
  const targets = rule.targets.flatMap((target) => {
    const targetId = migratedId(target.targetId)
    if (seen.has(targetId)) return []
    seen.add(targetId)
    return [targetId === target.targetId ? target : { ...target, targetId }]
  })
  const disabledTargetIds = [
    ...new Set(
      rule.disabledTargetIds.flatMap((id) => {
        const to = migratedId(id)
        // A disabled id with no target left on the rule is kept as is; one that merged stays off only if all were.
        return allOff.get(to) === false ? [] : [to]
      }),
    ),
  ]
  const overridden =
    rule.targetOverrides === undefined ? undefined : mergedOverrides(rule.targetOverrides, off)
  const moves = legacy.map((t) => [t.targetId, migratedId(t.targetId)] as const)
  return {
    rule: {
      ...rule,
      targets,
      disabledTargetIds,
      ...(overridden === undefined ? {} : { targetOverrides: overridden.merged }),
    },
    moves,
    overrideConflicts: overridden?.conflicts ?? [],
    narrowsSystemEvents:
      rule.delivery === 'system-event' &&
      moves.some(([, to]) => to === audienceTargetId('default')),
  }
}
