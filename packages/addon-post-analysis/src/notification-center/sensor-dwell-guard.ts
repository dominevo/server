/**
 * planning#1145, the hub's half: `sensorDwell` (fire when a sensor STAYS in a
 * state) reads the level of a device, so a NEW or UPDATED rule that carries it
 * is refused, loudly, on both save routes (the cap provider and the rule bridge)
 * unless it can ever fire:
 *  - the delivery is `device-event` (no other subject carries a sensor level),
 *  - it does not also carry `sensorTransition` (a dwell fires only on the dwell,
 *    never on a plain edge),
 *  - every `sensorKinds` entry has a level the hub can read (`sensorDwellOffered`),
 *  - the rule does not belong to the alarm (v1: an armed-state gate or an
 *    alarm-pulling action; the armed gate is judged here, the actions when passed).
 *
 * Judged on the same merged rule as the sibling guards, and not in Zod for the
 * reason `rule-family-guard.ts` gives: a stored rule must keep loading.
 */
import {
  type IScopedLogger,
  type NcAlarmMembershipSubject,
  type NcDelivery,
  ruleBelongsToAlarm,
  sensorDwellOffered,
} from '@dominevo/types'
import {
  mergedFamilySubject,
  type NcRuleFamilyGuardContext,
  type NcRuleFamilyPatch,
  type NcRuleFamilySubject,
} from './rule-family-guard.js'

const SENSOR_DWELL_DELIVERY: NcDelivery = 'device-event'

export type NcSensorDwellProblem = 'delivery' | 'sensorTransition' | 'level' | 'alarm'

const PROBLEM_TEXT: Readonly<Record<NcSensorDwellProblem, string>> = {
  delivery: 'applies only to a device-event rule',
  sensorTransition: 'cannot be combined with sensorTransition (a dwell fires only on the dwell)',
  level: 'needs sensorKinds that all have a readable level',
  alarm: 'is not allowed on a rule that belongs to the alarm',
}

export class NcSensorDwellRefusal extends Error {
  readonly delivery: NcDelivery
  readonly problem: NcSensorDwellProblem
  constructor(delivery: NcDelivery, problem: NcSensorDwellProblem) {
    super(`rule refused: sensorDwell ${PROBLEM_TEXT[problem]} (delivery '${delivery}')`)
    this.name = 'NcSensorDwellRefusal'
    this.delivery = delivery
    this.problem = problem
  }
}

export type NcSensorDwellContext = NcRuleFamilyGuardContext & {
  readonly actionStepsOf?: NcAlarmMembershipSubject['actionStepsOf']
}

export interface NcSensorDwellSubject extends NcRuleFamilySubject {
  readonly actions?: NcAlarmMembershipSubject['actions']
  /** Resolves an Action id to its steps; without it an Action cannot prove alarm membership. */
  readonly actionStepsOf?: NcAlarmMembershipSubject['actionStepsOf']
}

function problemOf(rule: NcSensorDwellSubject): NcSensorDwellProblem | null {
  const { conditions } = rule
  if (conditions.sensorDwell === undefined) return null
  if (rule.delivery !== SENSOR_DWELL_DELIVERY) return 'delivery'
  if (conditions.sensorTransition !== undefined) return 'sensorTransition'
  if (!sensorDwellOffered(conditions.sensorKinds)) return 'level'
  if (
    ruleBelongsToAlarm({
      conditions,
      actions: rule.actions,
      ...(rule.actionStepsOf !== undefined ? { actionStepsOf: rule.actionStepsOf } : {}),
    })
  )
    return 'alarm'
  return null
}

export function assertSensorDwell(rule: NcSensorDwellSubject): void {
  const problem = problemOf(rule)
  if (problem !== null) throw new NcSensorDwellRefusal(rule.delivery, problem)
}

function logRefusal(check: () => void, ctx: NcRuleFamilyGuardContext): void {
  try {
    check()
  } catch (err) {
    if (err instanceof NcSensorDwellRefusal) warnRefusal(ctx.logger, err, ctx)
    throw err
  }
}

function warnRefusal(
  logger: IScopedLogger,
  err: NcSensorDwellRefusal,
  ctx: NcRuleFamilyGuardContext,
): void {
  logger.warn('nc rule refused: sensorDwell', {
    meta: {
      ...(ctx.ruleId !== undefined ? { ruleId: ctx.ruleId } : {}),
      by: ctx.by,
      delivery: err.delivery,
      problem: err.problem,
    },
  })
}

/** The create path of both routes. */
export function guardRuleSensorDwell(rule: NcSensorDwellSubject, ctx: NcSensorDwellContext): void {
  logRefusal(
    () =>
      assertSensorDwell(
        ctx.actionStepsOf !== undefined ? { ...rule, actionStepsOf: ctx.actionStepsOf } : rule,
      ),
    ctx,
  )
}

/** What an update may carry for the dwell judgement: the three fields the merged rule is made of. */
export type NcSensorDwellPatch = NcRuleFamilyPatch & {
  readonly actions?: NcAlarmMembershipSubject['actions']
}

/**
 * The update path: the MERGED rule is judged — delivery, conditions AND actions
 * (a patch adding an alarm action to a dwell rule is the same refusal as a
 * create). A patch that changes none of the three is not judged.
 */
export function guardPatchSensorDwell(
  existing: NcSensorDwellSubject | null,
  patch: NcSensorDwellPatch,
  ctx: NcSensorDwellContext,
): void {
  if (existing === null) return
  const merged = mergedFamilySubject(existing, patch)
  if (merged === null && patch.actions === undefined) return
  const subject: NcSensorDwellSubject = {
    delivery: merged?.delivery ?? existing.delivery,
    conditions: merged?.conditions ?? existing.conditions,
    actions: patch.actions ?? existing.actions,
    ...(ctx.actionStepsOf !== undefined ? { actionStepsOf: ctx.actionStepsOf } : {}),
  }
  logRefusal(() => assertSensorDwell(subject), ctx)
}
