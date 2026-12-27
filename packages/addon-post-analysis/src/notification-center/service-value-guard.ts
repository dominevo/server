/**
 * May a rule carry this `serviceValue` gate? (planning#1662, D1301)
 *
 * One authority for the two write routes (`notificationRules.createRule/updateRule` and
 * `nc.createRule/updateRule`). What the hub knows to be wrong is refused by name; what could not
 * be asked is saved with a log line, and is not known until the service answers (D315).
 *
 * The gate reads what its owner reads, so only the owner sets it on a personal rule, and only the
 * owner changes what the rule does: see {@link assertServiceGateOwner}.
 */
import {
  checkServiceComparisons,
  type IScopedLogger,
  type NcRule,
  type NcRuleClearableKey,
  type NcRulePatch,
  type NcServiceValueCondition,
  serviceRefKey,
  type ServiceReason,
} from '@dominevo/types'
import type { NcServiceValueCache } from './service-value-cache.js'
import { doesTheSame } from './service-value-meaning.js'
import { mergedConditions } from './service-value-merge.js'
import { isPersonallyGated } from './service-value-privacy.js'
import type { NcServicesDoor } from './services-door.js'

export interface NcServiceGuardAsk {
  /** What is being saved; `null` / absent = no gate. */
  readonly condition: NcServiceValueCondition | null | undefined
  readonly ownerUserId: string | undefined
}

export interface NcServiceGuardContext {
  readonly logger: IScopedLogger
  readonly by: string
  readonly ruleId?: string
  readonly serviceValues: NcServiceValueCache | undefined
}

/** The answers that say "the owner cannot use this", unlike one that may come later. */
const NEVER_READABLE: readonly ServiceReason[] = ['not-visible', 'item-removed', 'no-binding']

function sameQuestion(a: NcServiceValueCondition, b: NcServiceValueCondition): boolean {
  return (
    serviceRefKey(a.ref) === serviceRefKey(b.ref) &&
    a.operator === b.operator &&
    a.unit === b.unit &&
    JSON.stringify(a.value) === JSON.stringify(b.value)
  )
}

async function problemOf(
  condition: NcServiceValueCondition,
  owner: string | undefined,
  services: NcServicesDoor,
): Promise<{ readonly refused?: string; readonly unchecked?: string }> {
  const { item } = condition.ref
  // The owner's own item is in no list an add-on can ask for: the read below judges it.
  const door: NcServicesDoor =
    owner === undefined || item === undefined
      ? services
      : {
          ...services,
          listItems: async () => ({ items: [{ id: item, name: null, owner: 'mine' }] }),
        }
  const check = await checkServiceComparisons([condition], door)
  if (check.status === 'refused') return { refused: check.problem }
  if (check.status === 'unchecked') return { unchecked: check.reason }
  if (owner === undefined) return {}
  try {
    const [answer] = await services.read(owner, [condition.ref])
    const reason = answer?.reason
    if (reason !== undefined && NEVER_READABLE.includes(reason)) {
      return {
        refused: 'what was chosen is not there any more, or the owner of the rule cannot see it',
      }
    }
    return {}
  } catch (err: unknown) {
    return { unchecked: String(err) }
  }
}

function assertOwnGate(ownerUserId: string | undefined, by: string): void {
  if (ownerUserId !== undefined && ownerUserId !== by) {
    throw new Error('serviceValue: only the owner of a personal rule chooses what it reads')
  }
}

export async function guardServiceValue(
  { condition, ownerUserId }: NcServiceGuardAsk,
  { logger, by, ruleId, serviceValues }: NcServiceGuardContext,
): Promise<void> {
  if (condition === null || condition === undefined) return
  assertOwnGate(ownerUserId, by)
  const services = serviceValues?.services
  const { refused, unchecked } =
    services === undefined
      ? { refused: undefined, unchecked: 'the services are not wired on this node' }
      : await problemOf(condition, ownerUserId, services)
  // which service a person's rule reads is not for the log
  const isPersonal = ownerUserId !== undefined
  const meta = {
    by,
    ruleId,
    ...(isPersonal ? {} : { service: condition.ref.service, value: condition.ref.value }),
  }
  if (refused !== undefined) {
    logger.info('notification rule refused: its service condition', { meta })
    throw new Error(`serviceValue: ${refused}`)
  }
  if (unchecked !== undefined) {
    logger.warn('notification rule saved with a service condition nobody could check', {
      meta: { ...meta, ...(isPersonal ? {} : { reason: unchecked }) },
    })
  }
  await serviceValues?.prime({ ownerUserId, ref: condition.ref })
}

export interface NcServicePatchAsk {
  readonly existing: NcRule | null | undefined
  readonly patch: NcRulePatch
  readonly clear: readonly NcRuleClearableKey[]
}

/** The gate the patch leaves on the rule, whose it is, and whether its question is a new one. */
interface GateAfterPatch {
  readonly gate: NcServiceValueCondition | undefined
  readonly ownerUserId: string | undefined
  readonly isAskedAgain: boolean
}

function resultOf({ existing, patch }: NcServicePatchAsk): GateAfterPatch {
  const stored = existing?.conditions.serviceValue
  const gate =
    patch.conditions === undefined
      ? stored
      : mergedConditions(patch.conditions, existing?.conditions).serviceValue
  const ownerUserId = patch.ownerUserId ?? existing?.ownerUserId
  const isAskedAgain =
    gate !== undefined &&
    (stored === undefined || !sameQuestion(gate, stored) || ownerUserId !== existing?.ownerUserId)
  return { gate, ownerUserId, isAskedAgain }
}

/**
 * Judged on the MERGED rule. While the gate stays: only the resulting owner sets what it asks, and
 * nobody but the owner changes what the rule does ({@link doesTheSame}): the others change what it is
 * called and whether it is on. Removing the gate (`null`) is
 * anybody's who may edit the rule.
 *
 * The store asks this again about the row it is about to replace: an owner may have set the gate
 * while the other checks of this update were waiting.
 */
export function assertServiceGateOwner(ask: NcServicePatchAsk, by: string): void {
  const { existing } = ask
  const { gate, ownerUserId, isAskedAgain } = resultOf(ask)
  if (gate === undefined) return
  if (
    existing !== null &&
    existing !== undefined &&
    isPersonallyGated(existing) &&
    existing.ownerUserId !== by &&
    !doesTheSame(existing, ask.patch, ask.clear)
  ) {
    throw new Error(
      'serviceValue: only the owner of this rule changes more than its name, its tags and whether it is on while it has a service condition; remove the condition first',
    )
  }
  if (isAskedAgain) assertOwnGate(ownerUserId, by)
}

/** One authority for both update routes: see {@link assertServiceGateOwner}. */
export async function guardPatchServiceValue(
  ask: NcServicePatchAsk,
  context: NcServiceGuardContext,
): Promise<void> {
  try {
    assertServiceGateOwner(ask, context.by)
  } catch (err: unknown) {
    context.logger.info('notification rule refused: what a personal rule does is its owner’s', {
      meta: { by: context.by, ruleId: context.ruleId },
    })
    throw err
  }
  const { gate, ownerUserId, isAskedAgain } = resultOf(ask)
  if (gate === undefined) return
  if (isAskedAgain) return guardServiceValue({ condition: gate, ownerUserId }, context)
  if (ask.patch.enabled === true) await primeServiceValue(ask.existing, context.serviceValues)
}

/** Read what a rule waits on now, for one that is about to be on. Never throws. */
export async function primeServiceValue(
  rule: NcRule | null | undefined,
  serviceValues: NcServiceValueCache | undefined,
): Promise<void> {
  const gate = rule?.conditions.serviceValue
  if (gate === undefined) return
  await serviceValues?.prime({ ownerUserId: rule?.ownerUserId, ref: gate.ref })
}
