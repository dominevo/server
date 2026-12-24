import type { ClusterNativeCapsChange, IScopedLogger } from '@dominevo/types'
import type { RemoteNativeCaps } from './device-bindings-store.js'

/**
 * Bring the push-fed `remoteNativeCaps` in line with an APPLIED node manifest,
 * and name the devices whose native caps it changed (planning#1510).
 *
 * The push cache answers before the cluster registry in every bindings read,
 * so a `native-unregistered` event that was dropped (D8) leaves a cap bound
 * for as long as the node lives, whatever its manifests say. A manifest in
 * which the SAME live process no longer lists a cap it had registered is the
 * confirmation the event could not give, and only that retracts the entry:
 * the same addon, on the same node, as the event itself would have required
 * (D663). A removal that is not confirmed (another incarnation's manifest was
 * replaced, or the node has no incarnation) retracts nothing: a restart is not
 * proof that a device lost a cap (D49), and the entries it leaves behind are
 * what keeps the device's features while its provider restores.
 *
 * Additions need no mirror here: a bindings read falls through to the registry
 * for a cap the push cache does not hold.
 */
export function reconcilePushedNativeCaps(
  remoteNativeCaps: RemoteNativeCaps,
  change: ClusterNativeCapsChange,
  logger: IScopedLogger,
): readonly number[] {
  if (change.removalConfirmed) {
    for (const { deviceId, capName, addonId } of change.removed) {
      const perDevice = remoteNativeCaps.get(deviceId)
      const pushed = perDevice?.get(capName)
      if (perDevice === undefined || pushed === undefined) continue
      if (pushed.addonId !== addonId || pushed.nodeId !== change.nodeId) continue
      perDevice.delete(capName)
      if (perDevice.size === 0) remoteNativeCaps.delete(deviceId)
      logger.info(
        'native cap retracted by its node manifest — the unregister event never arrived',
        {
          tags: { deviceId, addonId },
          meta: { capName, nodeId: change.nodeId },
        },
      )
    }
  } else if (change.removed.length > 0) {
    logger.debug('node manifest lists fewer native caps than the one it replaced — not a removal', {
      meta: {
        nodeId: change.nodeId,
        deviceIds: [...new Set(change.removed.map((ref) => ref.deviceId))],
      },
    })
  }
  return [...new Set([...change.added, ...change.removed].map((ref) => ref.deviceId))]
}
