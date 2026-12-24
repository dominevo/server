import type { ChildNativeCapsChange, IScopedLogger } from '@dominevo/types'
import type { RemoteNativeCaps } from './device-bindings-store.js'
import type { ProviderRetraction } from './feature-deriver.js'

/** One device a register frame touched, and the caps the frame's connection stopped listing for it. */
export interface ChildCapsDeviceChange {
  readonly deviceId: number
  readonly retractions: readonly ProviderRetraction[]
}

/**
 * Bring the push-fed `remoteNativeCaps` in line with what a hub child's
 * register frame changed in its device caps, and name the devices to settle
 * (planning#1510, D1238).
 *
 * The push cache is fed by `DeviceBindingsChanged` events, which may be
 * dropped (D8). The frame is the same statement over a channel that does not
 * drop: the change is the difference between two frames of ONE connection, so
 * a new connection's first frame removes nothing.
 *
 * - A cap the frame ADDED and the cache does not hold is written with the
 *   frame's addon and node. The frame does not carry which methods the
 *   provider implements, so the entry reads as "all of them", as an event from
 *   an older worker does; the event, when it arrives, overwrites it. An entry
 *   already present is never touched.
 * - A cap the frame REMOVED leaves the cache only when the entry belongs to
 *   that addon on that node, as the event itself would have required (D663).
 *   For the device's stored features it is a retraction CANDIDATE of the
 *   frame's connection, never a removal: a process that is stopping sheds its
 *   caps through the same frame.
 *
 * A runner emits the event the moment a cap is registered or unregistered and
 * sends the frame later (after its devices restored, then 200 ms after a
 * change), so the event normally lands first and the cache is already in
 * line. One line per frame says what the cache took from the frame instead.
 *
 * Covers hub children only. An agent's children have no such frame on the
 * hub: their caps follow the events alone.
 */
export function applyChildNativeCapsChange(
  remoteNativeCaps: RemoteNativeCaps,
  change: ChildNativeCapsChange,
  logger: IScopedLogger,
): readonly ChildCapsDeviceChange[] {
  const touched = new Map<number, ProviderRetraction[]>()
  const fromFrame = new Set<number>()
  let written = 0
  let dropped = 0
  for (const { deviceId, capName, addonId } of change.added) {
    if (!touched.has(deviceId)) touched.set(deviceId, [])
    const perDevice = remoteNativeCaps.get(deviceId) ?? new Map()
    if (perDevice.has(capName)) continue
    perDevice.set(capName, { addonId, nodeId: change.nodeId })
    remoteNativeCaps.set(deviceId, perDevice)
    fromFrame.add(deviceId)
    written += 1
  }
  for (const { deviceId, capName, addonId } of change.removed) {
    const retractions = touched.get(deviceId) ?? []
    retractions.push({ capName, addonId, nodeId: change.nodeId, connection: change.connection })
    touched.set(deviceId, retractions)
    const perDevice = remoteNativeCaps.get(deviceId)
    const pushed = perDevice?.get(capName)
    if (perDevice === undefined || pushed === undefined) continue
    if (pushed.addonId !== addonId || pushed.nodeId !== change.nodeId) continue
    perDevice.delete(capName)
    if (perDevice.size === 0) remoteNativeCaps.delete(deviceId)
    fromFrame.add(deviceId)
    dropped += 1
  }
  if (fromFrame.size > 0) {
    logger.info('native caps taken from a register frame — no event had arrived for them', {
      meta: {
        nodeId: change.nodeId,
        connection: change.connection,
        written,
        dropped,
        deviceIds: [...fromFrame].sort((a, b) => a - b),
      },
    })
  }
  return [...touched].map(([deviceId, retractions]) => ({ deviceId, retractions }))
}
