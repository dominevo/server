/**
 * One running HomeKit bridge: the runtime of a `hap-bridges` record (#422). The addon keeps one
 * of these per ENABLED record. It owns what is per bridge and nothing else: the identity a
 * controller pairs with, the lazy bridge accessory, what the bridge exposes (devices and actions)
 * and the accessories that exist for it right now. Everything shared across bridges (the decode
 * memos, the pinned ffmpeg, the clip store) stays on the addon.
 */
import type { ActionExports } from './action-exports.js'
import type { BridgeHost } from './bridge-host.js'
import type { ExposedConfigEntry, HapBridgeExportsBody } from './hap-export-records.js'
import type { HapBridgeIdentity } from './hap-instance-kinds.js'
import { accessoryUuidFor, type MapperKind } from './mappers/kind.js'
import type { Mapper } from './mappers/types.js'
import type { BuiltAccessoryShape } from './reconcile/accessory-shape.js'
import type { ExportTargetEntry } from '@dominevo/types/node'

/** A shape removal seen once and waiting for its second read (`SHAPE_REMOVAL_CONFIRM_MS`). */
export interface DeferredShapeRemoval {
  /** What was missing at the first observation (`caps -doorbell`). */
  readonly removals: readonly string[]
  readonly timer: ReturnType<typeof setTimeout>
  /** The window ended: the next reconcile is the confirming read. */
  readonly due: boolean
  /** How many confirmation windows this wait has opened, this one included. */
  readonly windows: number
}

/** The pacing of a device's forced rebuilds: when the last one ran and the one waiting, if any. */
export interface ForcedRebuildGate {
  readonly lastAt: number
  readonly timer: ReturnType<typeof setTimeout> | null
}

export class BridgeInstance {
  /** The devices of this bridge that have a live accessory, by device id. */
  readonly exposed = new Map<string, Mapper>()
  /**
   * The shape each live accessory was BUILT from, and its key, by device id. A reconcile compares
   * against this — not against the persisted key, which can describe a shape the accessory never
   * had (a doorbell bound after a boot built a plain camera). Dropped with the accessory.
   */
  readonly builtShapes = new Map<string, BuiltAccessoryShape>()
  /**
   * The reconcile running for a device, by device id. One at a time per device: a change that
   * lands meanwhile sets `rerun`, and the running one goes again with the latest state.
   */
  readonly reconcileFlights = new Map<string, { rerun: boolean }>()
  /**
   * Devices whose live accessory asked to be rebuilt although its shape key did not move (a
   * Television whose resolved key set changed): the next reconcile of the device rebuilds it.
   */
  readonly forcedRebuilds = new Set<string>()
  /** Pacing of the forced rebuilds per device id (`FORCED_REBUILD_MIN_INTERVAL_MS`). */
  readonly forcedRebuildGates = new Map<string, ForcedRebuildGate>()
  /** Pending rebuild timers per device id: debounce, cleared on detach. */
  readonly pendingRebuildTimers = new Map<string, ReturnType<typeof setTimeout>>()
  /**
   * Shape removals awaiting confirmation, by device id. A removal never rebuilds on its first
   * observation; cleared when confirmed, cancelled, or the accessory is detached.
   */
  readonly deferredRemovals = new Map<string, DeferredShapeRemoval>()
  /** Devices whose accessory was built and could not be published, by device id. */
  readonly publishFailed = new Set<string>()
  /** The network it was started on; `null` until its start is complete. */
  startedOn: { readonly bind: string | undefined } | null = null
  /** Set when the runtime is taken down: nothing may be published on it any more. */
  stopped = false
  actionExports: ActionExports | null = null
  /** Last advertised export fingerprints (the reconcile cache) of a NON-default bridge; the default one persists its own. */
  readonly syncState = new Map<number, ExportTargetEntry>()

  constructor(
    readonly id: string,
    /** The record's name as it was when this runtime started: the bridge's HomeKit label. */
    readonly name: string,
    readonly identity: HapBridgeIdentity,
    readonly bridgeHost: BridgeHost,
    /** What the bridge exposes; written through on every change. */
    public exposure: HapBridgeExportsBody,
  ) {}

  get pincode(): string {
    return this.identity.pincode
  }

  findEntry(deviceId: number): ExposedConfigEntry | null {
    const id = String(deviceId)
    return this.exposure.devices.find((e) => e.deviceId === id) ?? null
  }

  /** The HAP accessory uuid this bridge gives a device (`accessoryUuidFor`, salted per bridge). */
  accessoryUuidOf(kind: MapperKind, deviceId: number): string {
    return accessoryUuidFor(kind, deviceId, this.id)
  }

  /**
   * Every accessory uuid whose pairing state belongs to this bridge: the bridge itself, each live
   * accessory of a device and each exported action. What a Regenerate or a delete must wipe.
   */
  pairingUuids(): readonly string[] {
    const fromDevices = [...this.exposed.values()].flatMap((m) => m.accessories.map((a) => a.UUID))
    const kept = (this.exposure.keptPairings ?? []).map((k) =>
      this.accessoryUuidOf(k.mapperKind, Number.parseInt(k.deviceId, 10)),
    )
    return [
      ...new Set([
        this.identity.uuid,
        ...fromDevices,
        ...kept,
        ...(this.actionExports?.accessoryUuids() ?? []),
      ]),
    ]
  }
}
