/**
 * The `device-removal-hook` of the artifact store (D865): a deleted device loses the `media`
 * artifacts that belonged to it — their rows, their bodies under `<root>/<deviceId>/store/` and
 * their minted links — driven by the tombstone. Another device's artifacts are never touched.
 * Idempotent.
 */
import type { DeviceDataEntry, IDeviceRemovalHookProvider } from '@dominevo/types'

export const ARTIFACT_MEDIA_STORE_LABEL = 'artifactMedia'

export interface DeviceArtifactOps {
  removeDevice(deviceId: number): Promise<{ readonly rows: number; readonly bodies: number }>
  listDeviceHoldings(): Promise<ReadonlyMap<number, number>>
}

export function createArtifactRemovalHook(ops: DeviceArtifactOps): IDeviceRemovalHookProvider {
  return {
    onDeviceRemoved: async (input) => {
      const removed = await ops.removeDevice(input.deviceId)
      const count = Math.max(removed.rows, removed.bodies)
      const counts: Record<string, number> = {}
      if (count > 0) counts[ARTIFACT_MEDIA_STORE_LABEL] = count
      return { counts }
    },
    listDeviceData: async () => {
      const out: DeviceDataEntry[] = []
      for (const [deviceId, count] of await ops.listDeviceHoldings()) {
        if (deviceId > 0 && count > 0) out.push({ store: ARTIFACT_MEDIA_STORE_LABEL, deviceId, count })
      }
      return out
    },
  }
}
