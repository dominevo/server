/**
 * What the devices of a computed value offer and how the household shows it (planning#765). It hardly
 * ever changes, so it is asked once per device and kept as long as the house it belongs to. It is
 * taken BEFORE anybody's rights: whoever uses it asks first whether the person sees the device.
 */
import type { IScopedLogger, ReadingQuantity, RoleDisplayDefault } from '@dominevo/types'
import {
  type DeviceManagerPort,
  errorText,
  type ShownDeviceInfo,
} from '../camera-controls/linked-set.js'

export interface DeviceFacts {
  /** The readings it offers, by `cap|path`, and what each one measures. */
  readonly fields: ReadonlyMap<string, ReadingQuantity | undefined>
  readonly info: ShownDeviceInfo | null
}

export type RoleDefaults = Readonly<Record<string, RoleDisplayDefault>>

export interface HouseFacts {
  /** `null` = it could not be read; it is asked again the next time. */
  readonly factsOf: (deviceId: number) => Promise<DeviceFacts | null>
  /** How the household shows a kind of reading; empty when it could not be read. */
  readonly roleDefaults: () => Promise<RoleDefaults>
}

const NO_DEFAULTS: RoleDefaults = {}

/** Keeps what `read` answers. A `null` serves who already waits for it, and is not kept. */
function kept<K, T>(read: (key: K) => Promise<T | null>): (key: K) => Promise<T | null> {
  const held = new Map<K, Promise<T | null>>()
  return (key) => {
    const known = held.get(key)
    if (known !== undefined) return known
    const asked = read(key)
    held.set(key, asked)
    void asked.then((answer) => {
      if (answer === null) held.delete(key)
    })
    return asked
  }
}

export function houseFacts(manager: DeviceManagerPort, logger: IScopedLogger): HouseFacts {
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
  })
  const roles = kept(async (_: 'all'): Promise<RoleDefaults | null> => {
    try {
      return (await manager.getRoleDisplayDefaults({})).defaults
    } catch (err) {
      logger.warn('role display defaults unreadable — computed values use the metric default', {
        meta: { error: errorText(err) },
      })
      return null
    }
  })
  return { factsOf, roleDefaults: async () => (await roles('all')) ?? NO_DEFAULTS }
}
