import type { ChildNativeCapsChange, IScopedLogger } from '@dominevo/types'
import type { RemoteNativeCaps } from './device-bindings-store.js'

/** One device a register frame touched, and the caps the frame retracted from it. */
export interface ChildCapsDeviceChange {
  readonly deviceId: number
  readonly retractedCaps: readonly string[]
}

/**
 * Bring the push-fed `remoteNativeCaps` in line with what a hub child's
 * register frame changed in its device caps, and name the devices to settle
 * (planning#1510, D1238).
 *
 * The push cache is fed by `DeviceBindingsChanged` events, which may be
 * dropped (D8). The frame is the same statement over a channel that does not
 * drop: the change is the difference between two frames of ONE connection, so
 * a restart never reads as a removal (a new connection's first frame removes
 * nothing).
 *
 * - A cap the frame ADDED and the cache does not hold is written with the
 *   frame's addon and node. The frame does not carry which methods the
 *   provider implements, so the entry reads as "all of them", as an event from
 *   an older worker does; the event, when it arrives, overwrites it. An entry
 *   already present is never touched.
 * - A cap the frame REMOVED is retracted only when the cache entry belongs to
 *   that addon on that node, as the event itself would have required (D663).
 *
 * A runner emits the event the moment a cap is registered or unregistered and
 * sends the frame later (after its devices restored, then 200 ms after a
 * change), so the event normally lands first and nothing is written or said
 * here. The two lines below mean only that no event had arrived when the frame
 * did: it may have been dropped, or it may still be on its way, and the code
 * cannot tell which.
 *
 * Covers hub children only. An agent's children have no such frame on the
 * hub: their caps follow the events alone.
 */
export function applyChildNativeCapsChange(
  remoteNativeCaps: RemoteNativeCaps,
  change: ChildNativeCapsChange,
  logger: IScopedLogger,
): readonly ChildCapsDeviceChange[] {
  const retracted = new Map<number, string[]>()
  for (const { deviceId, capName, addonId } of change.added) {
    if (!retracted.has(deviceId)) retracted.set(deviceId, [])
    const perDevice = remoteNativeCaps.get(deviceId) ?? new Map()
    if (perDevice.has(capName)) continue
    perDevice.set(capName, { addonId, nodeId: change.nodeId })
    remoteNativeCaps.set(deviceId, perDevice)
    logger.info('native cap taken from its register frame — no register event had arrived for it', {
      tags: { deviceId, addonId },
      meta: { capName, nodeId: change.nodeId },
    })
  }
  for (const { deviceId, capName, addonId } of change.removed) {
    const caps = retracted.get(deviceId) ?? []
    retracted.set(deviceId, [...caps, capName])
    const perDevice = remoteNativeCaps.get(deviceId)
    const pushed = perDevice?.get(capName)
    if (perDevice === undefined || pushed === undefined) continue
    if (pushed.addonId !== addonId || pushed.nodeId !== change.nodeId) continue
    perDevice.delete(capName)
    if (perDevice.size === 0) remoteNativeCaps.delete(deviceId)
    logger.info(
      'native cap retracted by its register frame — no unregister event had arrived for it',
      {
        tags: { deviceId, addonId },
        meta: { capName, nodeId: change.nodeId },
      },
    )
  }
  return [...retracted].map(([deviceId, retractedCaps]) => ({ deviceId, retractedCaps }))
}
