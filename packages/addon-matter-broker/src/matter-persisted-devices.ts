import type { DeviceConstructor, DeviceManagerApi, DeviceType, IDevice } from '@dominevo/types'

/** The part of a persisted device row the adoption question needs. */
export interface PersistedRowRef {
  readonly stableId: string
  readonly parentDeviceId: number | null
}

/**
 * Reads the owner's durable device rows (device-manager `listPersistedByAddon`). It REJECTS when
 * the read fails: the in-process registry is empty until the restore pass, so it is never the
 * source of "is this node adopted", and a failed read is "unknown", never "none".
 */
export type ListPersistedRows = () => Promise<readonly PersistedRowRef[]>

/** A node's Container is persisted under a stableId derived from its fabric and node id. */
export async function isStableIdPersisted(
  list: ListPersistedRows,
  stableId: string,
): Promise<boolean> {
  const rows = await list()
  return rows.some((r) => r.parentDeviceId === null && r.stableId === stableId)
}

export interface AdoptNodeInput<T extends IDevice> {
  readonly devices: Pick<DeviceManagerApi, 'create'>
  readonly list: ListPersistedRows
  readonly stableId: string
  readonly deviceClass: DeviceConstructor<T>
  readonly config: Record<string, unknown>
  readonly type: DeviceType
  readonly name: string
  readonly integrationId: string
}

/**
 * Create the node Container. A stableId that already has a persisted row is re-resolved the
 * restore way: no initial meta, so the operator's name is never overwritten by the node's
 * product label. A failed read throws, and nothing is created.
 */
export async function createOrKeepNodeDevice<T extends IDevice>(
  input: AdoptNodeInput<T>,
): Promise<T> {
  const { devices, list, stableId, deviceClass, config, type, name, integrationId } = input
  if (await isStableIdPersisted(list, stableId)) {
    const { name: _label, ...withoutName } = config
    return devices.create(stableId, deviceClass, withoutName, null)
  }
  return devices.create(stableId, deviceClass, config, null, { type, name, integrationId })
}
