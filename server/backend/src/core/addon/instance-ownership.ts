/**
 * Whose row a call may touch. Some holders of `integration-instances` keep PERSONAL rows (a person's
 * notification targets and groups) and only they know the owner: the hub's registry row carries none.
 * The hub half of a switch or a delete acts on the registry, the devices and the links before the
 * addon sees the call, so it asks the holder first (planning#1615).
 */
import type { CapCaller, IIntegrationInstancesProvider, IScopedLogger } from '@dominevo/types'
import { errMsg } from '@dominevo/types'
import { TRPCError } from '@trpc/server'

/** A call on one existing instance, with the caller the router injected (absent: the hub itself). */
export interface InstanceCall {
  readonly id: string
  readonly caller?: CapCaller | undefined
}

export type InstanceAction = 'switch' | 'delete'

/** The refusal for a row that does not exist, which is also the one for a row of somebody else. */
export function noSuchInstanceError(
  id: string,
  action: InstanceAction,
  addonId?: string,
): TRPCError {
  const subject = addonId === undefined ? 'There is' : `Addon "${addonId}" has`
  return new TRPCError({
    code: 'NOT_FOUND',
    message: `${subject} no integration "${id}" to ${action}`,
  })
}

/** The caller when it is a non-admin; an administrator and the hub itself own every row. */
export function restrictedCallerOf(input: InstanceCall): CapCaller | undefined {
  return input.caller !== undefined && !input.caller.isAdmin ? input.caller : undefined
}

/** What {@link requireOwnInstance} names in its refusal and its log. */
export interface OwnershipCheck {
  readonly action: InstanceAction
  readonly addonId?: string
  readonly logger?: IScopedLogger
}

/**
 * Refuse a non-admin the holder does not answer the row to. Call it BEFORE the first side effect,
 * the link check included: "in use by" names rows too. An owner that cannot be read refuses the same
 * way, so the answer never says that the row exists; the log says why.
 */
export async function requireOwnInstance(
  provider: IIntegrationInstancesProvider,
  input: InstanceCall,
  check: OwnershipCheck,
): Promise<void> {
  const caller = restrictedCallerOf(input)
  if (caller === undefined) return
  let own = false
  try {
    own = (await provider.getInstance({ id: input.id, caller })) !== null
  } catch (err) {
    check.logger?.warn('refused: the owner of the instance could not be read', {
      tags: { ...(check.addonId === undefined ? {} : { addonId: check.addonId }) },
      meta: { phase: check.action, id: input.id, userId: caller.userId, error: errMsg(err) },
    })
  }
  if (!own) throw noSuchInstanceError(input.id, check.action, check.addonId)
}
