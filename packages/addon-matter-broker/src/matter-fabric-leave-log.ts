import type { IScopedLogger } from '@dominevo/types'
import type { NodeFabricLeave } from './matter-integration-manager.js'

export interface AdoptedNodeRef {
  readonly deviceId: number
  readonly nodeId: string
}

export interface FabricLeaveLogInput {
  readonly logger: IScopedLogger
  readonly brokerId: string
  /** What the controller reported per node (empty when no controller ran). */
  readonly leaves: readonly NodeFabricLeave[]
  /** The devices adopted from this fabric: one the controller never reported was NOT left. */
  readonly adopted: readonly AdoptedNodeRef[]
  readonly deviceIdFor: (nodeId: string) => number | null
}

/**
 * Say, per node, whether a removed fabric was left on the device. A node that kept our slot,
 * and an adopted device the controller never reached (a disabled fabric), are warnings the
 * operator acts on: the slot stays on the device until it is removed in the other controller.
 */
export function logFabricLeave(input: FabricLeaveLogInput): void {
  const { logger, brokerId, leaves, adopted, deviceIdFor } = input
  const reported = new Set<string>()
  for (const leave of leaves) {
    reported.add(leave.nodeId)
    const deviceId = deviceIdFor(leave.nodeId)
    const tags = deviceId !== null ? { deviceId } : { brokerId }
    const meta = { brokerId, nodeId: leave.nodeId, fabricLeftOnDevice: leave.fabricLeftOnDevice }
    if (leave.fabricLeftOnDevice) {
      logger.warn(
        'Matter: node still holds the fabric slot after removal (remove it in the other controller)',
        { tags, meta },
      )
    } else {
      logger.info('Matter: node left the fabric', { tags, meta })
    }
  }
  for (const device of adopted) {
    if (reported.has(device.nodeId)) continue
    logger.warn(
      'Matter: fabric NOT left on this device (the fabric was not running), its slot stays on the device (remove it in the other controller)',
      {
        tags: { deviceId: device.deviceId },
        meta: { brokerId, nodeId: device.nodeId, fabricLeftOnDevice: true },
      },
    )
  }
}
