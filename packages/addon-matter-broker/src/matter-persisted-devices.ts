import type { DeviceManagerApi, DeviceConstructor, IDevice, SavedDevice } from '@dominevo/types'
import type { DeviceType } from '@dominevo/types'

/** The part of a persisted device row the adoption question needs. */
export interface PersistedMatterRow {
  readonly id: number
  readonly stableId: string
  readonly config: Record<string, unknown>
}

/**
 * The owner's durable device list, as the kernel hands it to `restoreDevices`. The in-process
 * registry is EMPTY until that pass finishes, so "is this node adopted" is answered from here:
 * it waits for the list, and a list that never came is "unknown" (a rejection), never "none".
 */
export class PersistedMatterDevices {
  #rows: readonly PersistedMatterRow[] | null = null
  #settled = false
  #resolve: () => void = () => undefined
  #reject: (err: Error) => void = () => undefined
  readonly #known: Promise<void>

  constructor() {
    this.#known = new Promise<void>((resolve, reject) => {
      this.#resolve = resolve
      this.#reject = reject
    })
    // The waiter is whoever asks; an unobserved rejection must not become a process-level error.
    this.#known.catch(() => undefined)
  }

  /** The kernel delivered the persisted rows (top-level devices only matter here). */
  record(saved: readonly SavedDevice[]): void {
    if (this.#settled) return
    this.#settled = true
    this.#rows = saved
      .filter((d) => d.parentDeviceId === null)
      .map((d) => ({ id: d.id, stableId: d.stableId, config: d.config }))
    this.#resolve()
  }

  /** The list will not come (shutdown): everyone waiting gets "unknown". */
  abandon(reason: string): void {
    if (this.#settled) return
    this.#settled = true
    this.#reject(new Error(reason))
  }

  /** Waits for the persisted list; throws when it never arrived. */
  async isAdopted(brokerId: string, nodeId: string): Promise<boolean> {
    await this.#known
    return (this.#rows ?? []).some(
      (r) => r.config['brokerId'] === brokerId && r.config['nodeId'] === nodeId,
    )
  }

  /** Synchronous, for a path that runs long after boot; false while the list is unknown. */
  hasStableId(stableId: string): boolean {
    return (this.#rows ?? []).some((r) => r.stableId === stableId)
  }
}

export interface CreateNodeInput<T extends IDevice> {
  readonly devices: Pick<DeviceManagerApi, 'create'>
  readonly stableId: string
  readonly deviceClass: DeviceConstructor<T>
  readonly config: Record<string, unknown>
  /** The stableId already has a device (persisted or live). */
  readonly exists: boolean
  readonly type: DeviceType
  readonly name: string
  readonly integrationId: string
}

/**
 * Create the node Container. A stableId that already exists is re-resolved the restore way:
 * no initial meta, so the operator's name is never overwritten by the node's product label.
 */
export async function createOrKeepNodeDevice<T extends IDevice>(
  input: CreateNodeInput<T>,
): Promise<T> {
  const { devices, stableId, deviceClass, config, exists, type, name, integrationId } = input
  if (exists) {
    const { name: _label, ...withoutName } = config
    return devices.create(stableId, deviceClass, withoutName, null)
  }
  return devices.create(stableId, deviceClass, config, null, {
    type,
    name,
    integrationId,
  })
}
