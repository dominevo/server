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
  DeviceReference,
  DeviceRemovedInput,
  DeviceRemovedResult,
  DeviceRepointedReference,
  DeviceRepointInput,
  DeviceRepointResult,
  DeviceUseResult,
  IDeviceRemovalHookProvider,
  IScopedLogger,
} from '@dominevo/types'
import { repointSelector, selectionEcho } from '@dominevo/types'
import { clearPairingFiles, hasPairingState } from './accessory-publisher.js'
import type { ExposedConfigEntry, HapBridgeExportsBody, KeptPairing } from './hap-export-records.js'
import { accessoryUuidFor, SUPPORTED_MAPPER_KINDS } from './mappers/kind.js'

export interface HapRemovalDeps {
  readonly logger: IScopedLogger
  /** Every bridge's exposure by bridge id, running or not. */
  readonly exposures: () => Promise<ReadonlyMap<string, HapBridgeExportsBody>>
  /** Take the device out of a bridge: detach it (and wipe its pairing) when it runs, drop it from the record when not. */
  readonly forgetDevice: (bridgeId: string, deviceId: number) => Promise<void>
  /**
   * Move a bridge's exposure of one device onto another: detach the old one (a running bridge)
   * and write the record built by {@link moveExposureRecord}. The pairing of the old accessory
   * is wiped by the hook itself.
   */
  readonly moveExposure: (bridgeId: string, from: number, to: number) => Promise<ExposureMove>
}

export interface ExposureMove {
  /** The record after the move. */
  readonly body: HapBridgeExportsBody
  /** The target was already exposed, so the entry only left. */
  readonly merged: boolean
}

/**
 * The record with `from`'s exposed entry moved onto `to` (its name and settings kept), or `null`
 * when the bridge neither exposes nor keeps a pairing for `from`.
 */
export function moveExposureRecord(
  body: HapBridgeExportsBody,
  from: number,
  to: number,
): ExposureMove | null {
  const fromKey = String(from)
  const toKey = String(to)
  const entry = body.devices.find((e) => e.deviceId === fromKey)
  const keptFrom = (body.keptPairings ?? []).some((k) => k.deviceId === fromKey)
  if (entry === undefined && !keptFrom) return null
  const merged = body.devices.some((e) => e.deviceId === toKey)
  const withoutFrom = body.devices.filter((e) => e.deviceId !== fromKey)
  const devices: readonly ExposedConfigEntry[] =
    entry === undefined || merged ? withoutFrom : [...withoutFrom, { ...entry, deviceId: toKey }]
  const keptPairings: readonly KeptPairing[] = (body.keptPairings ?? []).filter(
    (k) => k.deviceId !== fromKey,
  )
  return { body: { ...body, devices, keptPairings }, merged: entry !== undefined && merged }
}

const PAIRING_LOST =
  'the HomeKit accessory id is derived from the device id, so the controller must add the accessory again'

/** The addon that owns the HomeKit exposure. */
const HAP_OWNER = 'export-hap'

/** The provider, with the re-point (optional on the capability) always present. */
export type HapRemovalHook = IDeviceRemovalHookProvider &
  Required<Pick<IDeviceRemovalHookProvider, 'repointDeviceReferences'>>

export function createHapRemovalHook(deps: HapRemovalDeps): HapRemovalHook {
  return {
    onDeviceRemoved: async (input: DeviceRemovedInput): Promise<DeviceRemovedResult> => {
      const log = deps.logger.withTags({ deviceId: input.deviceId })
      let stores = 0
      let paired = 0
      for (const bridgeId of (await deps.exposures()).keys()) {
        const held = SUPPORTED_MAPPER_KINDS.map((kind) =>
          accessoryUuidFor(kind, input.deviceId, bridgeId),
        ).filter(hasPairingState)
        stores += held.length
        // First: a running bridge wipes the pairing of a device it still carries itself, after the
        // detach, so no live accessory rewrites the blobs. What it left is wiped here.
        await deps.forgetDevice(bridgeId, input.deviceId)
        for (const uuid of held) {
          if (hasPairingState(uuid)) paired += clearPairingFiles(uuid, log, 'device removed')
        }
      }
      return { counts: { 'pairing-stores': stores, 'paired-controllers': paired } }
    },
    describeDeviceUse: async ({ deviceId }): Promise<DeviceUseResult> => {
      const references: DeviceReference[] = []
      try {
        for (const [bridgeId, body] of await deps.exposures()) {
          for (const exposed of body.devices) {
            if (Number.parseInt(exposed.deviceId, 10) !== deviceId) continue
            references.push({
              kind: 'export',
              owner: HAP_OWNER,
              refId: `${bridgeId}:${exposed.deviceId}`,
              label: `HomeKit bridge ${body.name}: ${exposed.displayName}`,
              effect: 'deleted-with-device',
            })
          }
          for (const kept of body.keptPairings ?? []) {
            if (Number.parseInt(kept.deviceId, 10) !== deviceId) continue
            references.push({
              kind: 'export',
              owner: HAP_OWNER,
              refId: `${bridgeId}:${kept.deviceId}:pairing`,
              label: `HomeKit bridge ${body.name}: pairing kept after unexpose`,
              effect: 'deleted-with-device',
            })
          }
        }
      } catch (err: unknown) {
        return {
          read: 'failed',
          error: err instanceof Error ? err.message : String(err),
          references: [],
        }
      }
      return { read: 'ok', error: null, references }
    },
    repointDeviceReferences: async (input: DeviceRepointInput): Promise<DeviceRepointResult> => {
      const { fromDeviceId: from, toDeviceId: to, dryRun } = input
      const log = deps.logger.withTags({ deviceId: from })
      const references: DeviceRepointedReference[] = []
      const selects = repointSelector(input)
      try {
        for (const [bridgeId, body] of await deps.exposures()) {
          if (!selects({ owner: HAP_OWNER, kind: 'export', refId: `${bridgeId}:${from}` })) continue
          const move = moveExposureRecord(body, from, to)
          if (move === null) continue
          const base = {
            kind: 'export' as const,
            owner: HAP_OWNER,
            refId: `${bridgeId}:${from}`,
            label: `HomeKit bridge ${body.name}`,
          }
          if (dryRun) {
            references.push({ ...base, outcome: 'would-repoint', detail: PAIRING_LOST })
            continue
          }
          try {
            const held = SUPPORTED_MAPPER_KINDS.map((kind) =>
              accessoryUuidFor(kind, from, bridgeId),
            ).filter(hasPairingState)
            const done = await deps.moveExposure(bridgeId, from, to)
            for (const uuid of held) {
              if (hasPairingState(uuid)) clearPairingFiles(uuid, log, 'device re-pointed')
            }
            log.info('HomeKit exposure re-pointed', {
              meta: { bridgeId, to, merged: done.merged },
            })
            references.push({
              ...base,
              outcome: done.merged ? 'merged' : 'repointed',
              detail: PAIRING_LOST,
            })
          } catch (err: unknown) {
            log.warn('HomeKit exposure NOT re-pointed', {
              meta: { bridgeId, to, error: String(err) },
            })
            references.push({
              ...base,
              outcome: 'cannot-repoint',
              detail: err instanceof Error ? err.message : String(err),
            })
          }
        }
      } catch (err: unknown) {
        return {
          read: 'failed',
          error: err instanceof Error ? err.message : String(err),
          references: [],
        }
      }
      return { read: 'ok', error: null, references, ...selectionEcho(input) }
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
