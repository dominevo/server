import { listNotificationTargets, type InstanceApi } from '@dominevo/types'

/**
 * Who owns a notification target (planning#946), read through `ctx.api` as the targets are NOW:
 * the target's `config.ownerUserId`. `null` when no target has that id or it has no owner; the
 * sharing store reads that as "administered by admins only".
 */
export async function notificationTargetOwner(
  api: InstanceApi,
  targetId: string,
): Promise<string | null> {
  const { targets } = await listNotificationTargets(api)
  return targets.find((target) => target.id === targetId)?.ownerUserId ?? null
}
