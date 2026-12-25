/**
 * What the devices of a computed value offer and how the household shows it (planning#765). It hardly
 * ever changes, so it is asked once per device and kept as long as the house it belongs to
 * (`fleet-snapshot`): a unit or a role default changed meanwhile shows some seconds later. It is taken
 * BEFORE anybody's rights: whoever uses it asks first whether the person sees the device.
 */
import type { IScopedLogger, ReadingQuantity, RoleDisplayDefault } from '@dominevo/types'
import {
  type DeviceManagerPort,
  errorText,
  type ShownDeviceInfo,
} from '../camera-controls/linked-set.js'
import { readInTime, type SharedReadClock } from './shared-read.js'

export interface DeviceFacts {
  /** The readings it offers, by `cap|path`, and what each one measures. */
  readonly fields: ReadonlyMap<string, ReadingQuantity | undefined>
  readonly info: ShownDeviceInfo | null
}

export type RoleDefaults = Readonly<Record<string, RoleDisplayDefault>>

export interface HouseFacts {
  /** `null` = it could not be read. It rejects when the answer does not come. Both are asked again. */
  readonly factsOf: (deviceId: number) => Promise<DeviceFacts | null>
  /** How the household shows a kind of reading; empty when it could not be read. Rejects as above. */
  readonly roleDefaults: () => Promise<RoleDefaults>
}

const NO_DEFAULTS: RoleDefaults = {}

/**
 * Keeps what `read` answers. A `null`, or an answer that does not come in time, serves who already
 * waits for it and is not kept.
 */
function kept<K, T>(
  read: (key: K) => Promise<T | null>,
  clock: SharedReadClock,
): (key: K) => Promise<T | null> {
  const held = new Map<K, Promise<T | null>>()
  return (key) => {
    const known = held.get(key)
    if (known !== undefined) return known
    const asked = readInTime(read(key), clock)
    held.set(key, asked)
    asked.then(
      (answer) => {
        if (answer === null) held.delete(key)
      },
      () => held.delete(key),
    )
    return asked
  }
}

export function houseFacts(
  manager: DeviceManagerPort,
  logger: IScopedLogger,
  clock: SharedReadClock,
): HouseFacts {
  const factsOf = kept(async (deviceId: number): Promise<DeviceFacts | null> => {
    try {
      const [wireable, info] = await Promise.all([
        manager.getWireableFields({ deviceId }),
        manager.getDevice({ deviceId }),
      ])
      const fields = wireable.caps.flatMap(({ cap, fields: own }) =>
        own
          .filter(({ item }) => item !== true)
          .map(({ path, quantity }) => [`${cap}|${path}`, quantity] as const),
      )
      return { fields: new Map(fields), info }
    } catch (err) {
      logger.warn('a device of a computed value could not be read — the reading is missing', {
        tags: { deviceId },
        meta: { error: errorText(err) },
      })
      return null
    }
  }, clock)
  const roles = kept(async (_: 'all'): Promise<RoleDefaults | null> => {
    try {
      return (await manager.getRoleDisplayDefaults({})).defaults
    } catch (err) {
      logger.warn('role display defaults unreadable — computed values use the metric default', {
        meta: { error: errorText(err) },
      })
      return null
    }
  }, clock)
  return { factsOf, roleDefaults: async () => (await roles('all')) ?? NO_DEFAULTS }
}
