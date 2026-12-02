/**
 * The devices that are no longer exposed but whose HomeKit pairing is KEPT on purpose
 * (planning#873): a plain unexpose does not wipe it, so a Regenerate or a bridge delete must
 * still know which accessory uuids to wipe. Persisted on the bridge's exposure record.
 */
import type { KeptPairing } from './hap-export-records.js'
import type { MapperKind } from './mappers/kind.js'

/**
 * The list after `deviceId` changed: dropped, then re-added under `keepAs` when its pairing is
 * kept (`null` when it is live again or its pairing was wiped).
 */
export function withKeptPairing(
  current: readonly KeptPairing[] | undefined,
  deviceId: string,
  keepAs: MapperKind | null,
): readonly KeptPairing[] {
  const others = (current ?? []).filter((k) => k.deviceId !== deviceId)
  return keepAs === null ? others : [...others, { deviceId, mapperKind: keepAs }]
}

/**
 * Whether a per-camera settings refresh wipes the pairing. Only a move on or off the bridge
 * does: a standalone accessory and a bridged one are different identities to iOS, and the stale
 * blob would make the accessory advertise `sf=0`. A source or HKSV change keeps it.
 */
export function refreshWipesPairing(wasBridged: boolean, willBridge: boolean): boolean {
  return wasBridged !== willBridge
}
