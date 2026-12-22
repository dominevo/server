/**
 * The hub's half of planning#1481: `replaces` names OTHER rules that exist, and the links never
 * make a loop. A rule naming itself, naming a rule that is not there, or closing a cycle
 * (directly, or through other rules) is refused on both save routes (the cap provider and the
 * `nc.*` bridge), with the rules' names in the message.
 *
 * Not in Zod, for the reason `rule-family-guard.ts` gives: a refine would also run when the
 * store LOADS a rule. Only a save that TOUCHES `replaces` is judged; a stored link whose rule
 * was deleted is removed by the store at the delete, so a stored rule is never refused later.
 */
import type { NcReplaces, NcRule, NcRuleClearableKey, NcRulePatch } from '@dominevo/types'
import type { NcRuleFamilyGuardContext } from './rule-family-guard.js'

/** What the guard reads of a rule. */
export type NcReplacesRule = Pick<NcRule, 'id' | 'name' | 'replaces' | 'ownerUserId'>

/** Which rules a caller may name: an admin any, anybody else only the rules they could edit. */
export type NcMayName = (ruleId: string) => boolean

export function mayNameFor(
  caller: { readonly userId: string; readonly isAdmin: boolean },
  rules: readonly NcReplacesRule[],
): NcMayName | undefined {
  if (caller.isAdmin) return undefined
  const owned = new Set(rules.filter((r) => r.ownerUserId === caller.userId).map((r) => r.id))
  return (id) => owned.has(id)
}

export class NcReplacesRefusal extends Error {
  readonly reason: 'self' | 'unknown' | 'loop'
  readonly ruleNames: readonly string[]
  constructor(reason: 'self' | 'unknown' | 'loop', ruleNames: readonly string[], message: string) {
    super(message)
    this.name = 'NcReplacesRefusal'
    this.reason = reason
    this.ruleNames = ruleNames
  }
}

/** The names a chain of rule ids reads as; an id with no rule reads as itself. */
function nameOf(rules: readonly NcReplacesRule[], id: string): string {
  return rules.find((r) => r.id === id)?.name ?? id
}

/**
 * Judge ONE rule's `replaces` against the other rules. `ownId` is absent on a create: nobody
 * points at a rule that does not exist yet, so only the first two refusals can happen.
 */
export function assertReplaces(input: {
  readonly ownId?: string
  readonly ownName: string
  readonly replaces: NcReplaces | undefined
  readonly rules: readonly NcReplacesRule[]
  /** Absent = any rule may be named (an admin). A rule it refuses reads as one that is not there. */
  readonly mayName?: NcMayName
  /**
   * Links the rule already stores: an administrator may have set them, so saving the rule keeps
   * them without `mayName` judging them again. Only an id ADDED by this save is judged.
   */
  readonly keep?: readonly string[]
}): void {
  const { ownId, ownName, replaces, rules, mayName, keep = [] } = input
  if (replaces === undefined) return
  const known = new Set(rules.map((r) => r.id))
  if (ownId !== undefined && replaces.ruleIds.includes(ownId)) {
    throw new NcReplacesRefusal(
      'self',
      [ownName],
      `rule refused: "${ownName}" cannot replace itself`,
    )
  }
  const unknown = replaces.ruleIds.filter(
    (id) => !known.has(id) || (mayName !== undefined && !keep.includes(id) && !mayName(id)),
  )
  if (unknown.length > 0) {
    throw new NcReplacesRefusal(
      'unknown',
      unknown,
      `rule refused: "${ownName}" replaces a rule that does not exist (${unknown.join(', ')})`,
    )
  }
  if (ownId === undefined) return
  const edges = new Map<string, readonly string[]>(
    rules.map((r) => [r.id, r.replaces?.ruleIds ?? []]),
  )
  edges.set(ownId, replaces.ruleIds)
  for (const start of replaces.ruleIds) {
    const path = pathBackTo(edges, start, ownId)
    if (path === null) continue
    // A caller who may not name a rule on the circle is not told its name either.
    if (mayName !== undefined && path.some((id) => id !== ownId && !mayName(id))) {
      throw new NcReplacesRefusal(
        'loop',
        [ownName],
        `rule refused: "${ownName}" would close a circle of replaced rules`,
      )
    }
    const names = [ownName, ...path.map((id) => nameOf(rules, id))]
    throw new NcReplacesRefusal(
      'loop',
      names,
      `rule refused: replacing rules in a circle (${names.map((n) => `"${n}"`).join(' -> ')})`,
    )
  }
}

/** The ids walked from `start` until `target` is reached (inclusive), or null. Bounded by the graph. */
function pathBackTo(
  edges: ReadonlyMap<string, readonly string[]>,
  start: string,
  target: string,
): readonly string[] | null {
  const seen = new Set<string>()
  const walk = (id: string, trail: readonly string[]): readonly string[] | null => {
    if (id === target) return [...trail, id]
    if (seen.has(id)) return null
    seen.add(id)
    for (const next of edges.get(id) ?? []) {
      const found = walk(next, [...trail, id])
      if (found !== null) return found
    }
    return null
  }
  return walk(start, [])
}

function logRefusal(check: () => void, ctx: NcRuleFamilyGuardContext): void {
  try {
    check()
  } catch (err) {
    if (err instanceof NcReplacesRefusal) {
      ctx.logger.warn('nc rule refused: replaces links to a rule that cannot be replaced', {
        meta: {
          ...(ctx.ruleId !== undefined ? { ruleId: ctx.ruleId } : {}),
          by: ctx.by,
          reason: err.reason,
          rules: err.ruleNames,
        },
      })
    }
    throw err
  }
}

/** The create path of both routes. */
export function guardRuleReplaces(
  rule: { readonly name: string; readonly replaces?: NcReplaces },
  ctx: NcRuleFamilyGuardContext,
  rules: readonly NcReplacesRule[],
  mayName?: NcMayName,
): void {
  logRefusal(
    () =>
      assertReplaces({
        ownName: rule.name,
        replaces: rule.replaces,
        rules,
        ...(mayName !== undefined ? { mayName } : {}),
      }),
    ctx,
  )
}

/** The update path of both routes: only a patch that sets `replaces` is judged. */
export function guardPatchReplaces(
  existing: NcReplacesRule | undefined,
  patch: Pick<NcRulePatch, 'name' | 'replaces'>,
  clear: readonly NcRuleClearableKey[],
  ctx: NcRuleFamilyGuardContext,
  rules: readonly NcReplacesRule[],
  mayName?: NcMayName,
): void {
  if (patch.replaces === undefined || clear.includes('replaces') || existing === undefined) return
  logRefusal(
    () =>
      assertReplaces({
        ownId: existing.id,
        ownName: patch.name ?? existing.name,
        replaces: patch.replaces,
        rules,
        ...(existing.replaces !== undefined ? { keep: existing.replaces.ruleIds } : {}),
        ...(mayName !== undefined ? { mayName } : {}),
      }),
    ctx,
  )
}
