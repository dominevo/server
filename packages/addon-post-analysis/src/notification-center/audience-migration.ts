/**
 * audience-migration — a rule that targets a system bucket row targets the audience that row stood
 * for (planning#1042): Admin → "Admins only"; Alarm and Regular → "Dominevo". Pure and idempotent:
 * a rule with no legacy id comes back as the very same object, so a second boot rewrites nothing.
 *
 * The category the old row implied is not stored on the rule: the notification center derives it
 * from the row at build time (`categoryOf`), and a row still queued on an old id keeps resolving
 * through the alias in the output provider.
 */
import { legacyAudienceTargetId } from '@dominevo/types'
import type { NcRule } from '@dominevo/types'

/** The id a target is stored under after the migration: the audience, or the id unchanged. */
function migratedId(targetId: string): string {
  return legacyAudienceTargetId(targetId) ?? targetId
}

function uniqueInOrder(ids: readonly string[]): string[] {
  return [...new Set(ids)]
}

export function migrateAudienceTargets(rule: NcRule): NcRule {
  const touched =
    rule.targets.some((t) => migratedId(t.targetId) !== t.targetId) ||
    rule.disabledTargetIds.some((id) => migratedId(id) !== id) ||
    Object.keys(rule.targetOverrides ?? {}).some((id) => migratedId(id) !== id)
  if (!touched) return rule
  const seen = new Set<string>()
  const targets = rule.targets.flatMap((target) => {
    const targetId = migratedId(target.targetId)
    if (seen.has(targetId)) return []
    seen.add(targetId)
    return [targetId === target.targetId ? target : { ...target, targetId }]
  })
  const overrides = rule.targetOverrides
  // An override already stored under the audience id wins over one carried over from a legacy id.
  const targetOverrides =
    overrides === undefined
      ? undefined
      : {
          ...Object.fromEntries(
            Object.entries(overrides)
              .filter(([id]) => migratedId(id) !== id)
              .map(([id, override]) => [migratedId(id), override] as const),
          ),
          ...Object.fromEntries(Object.entries(overrides).filter(([id]) => migratedId(id) === id)),
        }
  return {
    ...rule,
    targets,
    disabledTargetIds: uniqueInOrder(rule.disabledTargetIds.map(migratedId)),
    ...(targetOverrides === undefined ? {} : { targetOverrides }),
  }
}
