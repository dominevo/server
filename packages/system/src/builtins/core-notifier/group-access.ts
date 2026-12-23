/**
 * Who may act on a notifier group (planning#1259 S2.6): an administrator, or the group's owner.
 *
 * ONE function decides it, and posting, history, the look image, the magic code and every other
 * per-group method call it: a second copy of the rule is the one that drifts. The caller is the
 * authenticated one the router injected (`CapCaller`), never a value out of an input.
 *
 * An owner is the user whose id the group's `ownerUserId` carries; a group with no owner (a legacy
 * one) has none, so only an administrator reaches it. A caller who is not entitled is refused
 * `not-allowed` whether the group exists or not, so a user cannot probe another user's group ids.
 */
import {
  type CapCaller,
  groupScopeOf,
  type IScopedLogger,
  NOTIFIER_GROUP_KIND,
  type Target,
} from '@dominevo/types'
import { groupError } from './group-errors.js'

export interface GroupAccessDeps {
  readonly groups: { readonly getById: (id: string) => Promise<Target | null> }
  readonly logger: IScopedLogger
}

/** Whether `caller` may act on `group`: an administrator, or the owner. */
export function mayActOnGroup(caller: CapCaller, group: Target): boolean {
  if (caller.isAdmin) return true
  const { ownerUserId } = groupScopeOf(group.config)
  return ownerUserId !== null && ownerUserId === caller.userId
}

/** The group `groupId` for a caller who may act on it, else the typed refusal; `action` names the call in the log. */
export async function requireGroupAccess(
  deps: GroupAccessDeps,
  groupId: string,
  caller: CapCaller,
  action: string,
): Promise<Target> {
  const found = await deps.groups.getById(groupId)
  const group = found !== null && found.kind === NOTIFIER_GROUP_KIND ? found : null
  if (group === null) {
    deps.logger.warn(`group ${action} refused: no such group`, {
      meta: { groupId, by: caller.userId },
    })
    throw groupError(caller.isAdmin ? 'not-found' : 'not-allowed')
  }
  if (!mayActOnGroup(caller, group)) {
    deps.logger.warn(
      `group ${action} refused: the caller is neither an administrator nor the owner`,
      {
        meta: { groupId, by: caller.userId },
      },
    )
    throw groupError('not-allowed')
  }
  return group
}
