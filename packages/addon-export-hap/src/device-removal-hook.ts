/**
 * export-hap's `device-removal-hook` (D865): a device deleted from the hub takes its HomeKit
 * pairing state with it. A plain unexpose KEEPS that state (planning#873), so without this a
 * deleted device's AccessoryInfo, IdentifierCache and ControllerStorage would stay forever.
 *
 * The accessory uuid is a pure function of (kind, device id, bridge id), and the files are keyed
 * by it, so no bridge has to be running: every PERSISTED bridge and both shapes are tried, and a
 * shape that never carried the device has no stored state and is skipped.
 */
import type {
  DeviceDataEntry,
  DeviceRemovedInput,
  DeviceRemovedResult,
  IDeviceRemovalHookProvider,
  IScopedLogger,
} from '@dominevo/types'
import { clearPairingFiles, hasPairingState } from './accessory-publisher.js'
import type { HapBridgeExportsBody } from './hap-export-records.js'
import { accessoryUuidFor, SUPPORTED_MAPPER_KINDS } from './mappers/kind.js'

export interface HapRemovalDeps {
  readonly logger: IScopedLogger
  /** Every bridge's exposure by bridge id, running or not. */
  readonly exposures: () => Promise<ReadonlyMap<string, HapBridgeExportsBody>>
  /** Take the device out of a bridge: detach it when it runs, drop it from the record when not. */
  readonly forgetDevice: (bridgeId: string, deviceId: number) => Promise<void>
}

export function createHapRemovalHook(deps: HapRemovalDeps): IDeviceRemovalHookProvider {
  return {
    onDeviceRemoved: async (input: DeviceRemovedInput): Promise<DeviceRemovedResult> => {
      const log = deps.logger.withTags({ deviceId: input.deviceId })
      let stores = 0
      let paired = 0
      for (const bridgeId of (await deps.exposures()).keys()) {
        for (const kind of SUPPORTED_MAPPER_KINDS) {
          const uuid = accessoryUuidFor(kind, input.deviceId, bridgeId)
          if (!hasPairingState(uuid)) continue
          stores += 1
          paired += clearPairingFiles(uuid, log, 'device removed')
        }
        await deps.forgetDevice(bridgeId, input.deviceId)
      }
      return { counts: { 'pairing-stores': stores, 'paired-controllers': paired } }
    },
    listDeviceData: async (): Promise<readonly DeviceDataEntry[]> => {
      const entries: DeviceDataEntry[] = []
      for (const [bridgeId, body] of await deps.exposures()) {
        for (const kept of body.keptPairings ?? []) {
          const deviceId = Number.parseInt(kept.deviceId, 10)
          if (!Number.isFinite(deviceId) || deviceId <= 0) continue
          if (hasPairingState(accessoryUuidFor(kept.mapperKind, deviceId, bridgeId))) {
            entries.push({ store: 'hap-pairing', deviceId, count: 1 })
          }
        }
      }
      return entries
    },
  }
}
