/**
 * export-hap's `device-removal-hook` (D865): a device deleted from the hub takes its HomeKit
 * pairing state with it. A plain unexpose KEEPS that state (planning#873), so without this a
 * deleted device's AccessoryInfo, IdentifierCache and ControllerStorage would stay forever.
 *
 * The accessory uuid is a pure function of (kind, device id, bridge id), so every bridge and
 * both shapes are tried; a shape that never carried the device has no stored state and is skipped.
 */
import type {
  DeviceDataEntry,
  DeviceRemovedInput,
  DeviceRemovedResult,
  IDeviceRemovalHookProvider,
  IScopedLogger,
} from '@dominevo/types'
import type { BridgeInstance } from './bridge-instance.js'
import { clearPairingFiles, hasPairingState } from './accessory-publisher.js'
import { SUPPORTED_MAPPER_KINDS } from './mappers/kind.js'

export interface HapRemovalDeps {
  readonly logger: IScopedLogger
  readonly bridges: () => Iterable<BridgeInstance>
  /** Drop the device from the bridge's kept-pairings list. */
  readonly forgetKept: (inst: BridgeInstance, deviceId: number) => Promise<void>
}

/** The pairing stores of one device across every bridge: the uuids that have state on disk. */
function storedUuids(bridges: Iterable<BridgeInstance>, deviceId: number): readonly string[] {
  const uuids: string[] = []
  for (const inst of bridges) {
    for (const kind of SUPPORTED_MAPPER_KINDS) {
      const uuid = inst.accessoryUuidOf(kind, deviceId)
      if (hasPairingState(uuid)) uuids.push(uuid)
    }
  }
  return uuids
}

export function createHapRemovalHook(deps: HapRemovalDeps): IDeviceRemovalHookProvider {
  return {
    onDeviceRemoved: async (input: DeviceRemovedInput): Promise<DeviceRemovedResult> => {
      const log = deps.logger.withTags({ deviceId: input.deviceId })
      let stores = 0
      let paired = 0
      for (const inst of deps.bridges()) {
        for (const kind of SUPPORTED_MAPPER_KINDS) {
          const uuid = inst.accessoryUuidOf(kind, input.deviceId)
          if (!hasPairingState(uuid)) continue
          stores += 1
          paired += clearPairingFiles(uuid, log, 'device removed')
        }
        await deps.forgetKept(inst, input.deviceId)
      }
      return { counts: { 'pairing-stores': stores, 'paired-controllers': paired } }
    },
    listDeviceData: async (): Promise<readonly DeviceDataEntry[]> => {
      const entries: DeviceDataEntry[] = []
      for (const inst of deps.bridges()) {
        for (const kept of inst.exposure.keptPairings ?? []) {
          const deviceId = Number.parseInt(kept.deviceId, 10)
          if (!Number.isFinite(deviceId) || deviceId <= 0) continue
          const count = storedUuids([inst], deviceId).length
          if (count > 0) entries.push({ store: 'hap-pairing', deviceId, count })
        }
      }
      return entries
    },
  }
}
