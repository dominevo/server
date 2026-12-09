/**
 * The hub's half of planning#1059: a NEW or UPDATED rule does not name the class
 * `package` on an `immediate` / `track-end` delivery — a parcel is a
 * `package-event` rule. Refused, loudly, on both save routes (the cap provider
 * and the rule bridge), judged on the merged rule like the audio guard.
 *
 * Not in Zod, for the reason `detection-audio-guard.ts` gives: a rule stored
 * before this must keep loading. The loader reports those once per rule
 * ({@link warnPackageClassTrackRules}); nothing is rewritten.
 */
import type { IScopedLogger, NcRule } from '@dominevo/types'
import { ncPackageDeliveryProblem } from '@dominevo/types'
import {
  mergedFamilySubject,
  type NcRuleFamilyGuardContext,
  type NcRuleFamilyPatch,
  type NcRuleFamilySubject,
} from './rule-family-guard.js'

export class NcPackageDeliveryRefusal extends Error {
  readonly problem: string
  constructor(problem: string) {
    super(`rule refused: ${problem}`)
    this.name = 'NcPackageDeliveryRefusal'
    this.problem = problem
  }
}

export function assertPackageDelivery(rule: NcRuleFamilySubject): void {
  const problem = ncPackageDeliveryProblem(rule)
  if (problem !== null) throw new NcPackageDeliveryRefusal(problem)
}

function logRefusal(check: () => void, ctx: NcRuleFamilyGuardContext): void {
  try {
    check()
  } catch (err) {
    if (err instanceof NcPackageDeliveryRefusal) {
      ctx.logger.warn('nc rule refused: package class on a track delivery', {
        meta: {
          ...(ctx.ruleId !== undefined ? { ruleId: ctx.ruleId } : {}),
          by: ctx.by,
          problem: err.problem,
        },
      })
    }
    throw err
  }
}

/** The create path of both routes. */
export function guardRulePackageDelivery(
  rule: NcRuleFamilySubject,
  ctx: NcRuleFamilyGuardContext,
): void {
  logRefusal(() => assertPackageDelivery(rule), ctx)
}

/** The update path: the merged rule, only when the patch changes delivery or conditions. */
export function guardPatchPackageDelivery(
  existing: NcRuleFamilySubject | null,
  patch: NcRuleFamilyPatch,
  ctx: NcRuleFamilyGuardContext,
): void {
  if (existing === null) return
  const merged = mergedFamilySubject(existing, patch)
  if (merged === null) return
  logRefusal(() => assertPackageDelivery(merged), ctx)
}

/** The loader's half: a stored rule that can never fire is KEPT and reported once per rule. */
export function warnPackageClassTrackRules(
  rules: readonly NcRule[],
  alreadyWarned: ReadonlySet<string>,
  logger: IScopedLogger,
): readonly string[] {
  const reported: string[] = []
  for (const rule of rules) {
    if (alreadyWarned.has(rule.id)) continue
    const problem = ncPackageDeliveryProblem(rule)
    if (problem === null) continue
    logger.warn('notification rule can never fire on a parcel — kept as it is; recreate it', {
      meta: { ruleId: rule.id, name: rule.name, problem },
    })
    reported.push(rule.id)
  }
  return reported
}
