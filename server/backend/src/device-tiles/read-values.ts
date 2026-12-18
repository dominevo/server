/**
 * `deviceTiles.readValues` (planning#1353): the values a widget binds, read for a person.
 *
 * Per item the answer is the value in the BASE unit of its quantity plus the unit and
 * precision to draw it in, or `null` with a typed reason — an unreadable value is never `0`
 * (D393). A device the caller may not see answers `not-visible`, the same as one that does not
 * exist. The caps come from `getBindings` only (D12): the cap name alone is never trusted.
 * Display resolves through `resolveReadingDisplay`, the rule the admin's own sensor rows use:
 * the device's override, else its role's defaults, else the metric default.
 */
import {
  resolveReadingDisplay,
  type IScopedLogger,
  type ReadingQuantity,
  type ReadValueItem,
  type ReadValueReason,
  type ReadValueResult,
  type RoleDisplayDefault,
} from '@dominevo/types'
import type { DeviceManagerPort, ShownDeviceInfo } from '../camera-controls/linked-set.js'
import { errorText } from '../camera-controls/linked-set.js'

type ReadScalar = number | string | boolean

export interface ReadValuesDeps {
  readonly deviceManager: DeviceManagerPort
  /** Whether the caller may see the device (the one gate every tile read is judged by). */
  readonly mayView: (deviceId: number) => boolean
  readonly logger: IScopedLogger
}

const unread = (reason: ReadValueReason): ReadValueResult => ({
  value: null,
  quantity: null,
  display: null,
  reason,
})

function scalarAt(status: unknown, path: string): ReadScalar | null {
  let cursor: unknown = status
  for (const segment of path.split('.')) {
    if (cursor === null || typeof cursor !== 'object') return null
    cursor = Reflect.get(cursor, segment)
  }
  if (typeof cursor === 'number') return Number.isFinite(cursor) ? cursor : null
  if (typeof cursor === 'string' || typeof cursor === 'boolean') return cursor
  return null
}

/** What one device contributes: its bound caps, quantities and display rule. */
interface DeviceFacts {
  readonly caps: ReadonlySet<string>
  readonly quantityOf: (cap: string, path: string) => ReadingQuantity | undefined
  readonly info: ShownDeviceInfo | null
}

export async function readValues(
  deps: ReadValuesDeps,
  items: readonly ReadValueItem[],
): Promise<ReadValueResult[]> {
  const { deviceManager, logger } = deps
  const out: (ReadValueResult | null)[] = items.map(() => null)
  const seen = new Map<number, boolean>()
  const visible = (id: number): boolean => {
    const known = seen.get(id)
    if (known !== undefined) return known
    const answer = deps.mayView(id)
    seen.set(id, answer)
    return answer
  }
  const wanted: number[] = []
  items.forEach((item, i) => {
    if (!visible(item.deviceId)) {
      out[i] = unread('not-visible')
      return
    }
    if (item.cap === undefined || item.path === undefined) {
      out[i] = unread('no-binding')
      return
    }
    if (!wanted.includes(item.deviceId)) wanted.push(item.deviceId)
  })

  const facts = new Map<number, DeviceFacts | null>()
  let roleDefaults: Readonly<Record<string, RoleDisplayDefault>> = {}
  if (wanted.length > 0) {
    try {
      roleDefaults = (await deviceManager.getRoleDisplayDefaults({})).defaults
    } catch (err) {
      logger.warn('readValues: role display defaults unreadable — role defaults skipped', {
        meta: { error: errorText(err) },
      })
    }
    await Promise.all(
      wanted.map(async (deviceId) => {
        try {
          const [bindings, wireable, info] = await Promise.all([
            deviceManager.getBindings({ deviceId }),
            deviceManager.getWireableFields({ deviceId }),
            deviceManager.getDevice({ deviceId }),
          ])
          const quantities = new Map<string, ReadingQuantity>()
          for (const entry of wireable.caps) {
            for (const field of entry.fields) {
              if (field.quantity !== undefined)
                quantities.set(`${entry.cap}\u0000${field.path}`, field.quantity)
            }
          }
          facts.set(deviceId, {
            caps: new Set(bindings.entries.map((e) => e.capName)),
            quantityOf: (cap, path) => quantities.get(`${cap}\u0000${path}`),
            info,
          })
        } catch (err) {
          facts.set(deviceId, null)
          logger.warn('readValues: the device could not be read — its items answer read-failed', {
            tags: { deviceId },
            meta: { error: errorText(err) },
          })
        }
      }),
    )
  }

  // One status batch per cap, over the devices that bind it.
  const devicesOfCap = new Map<string, number[]>()
  items.forEach((item, i) => {
    if (out[i] !== null || item.cap === undefined) return
    const f = facts.get(item.deviceId)
    if (f === null || f === undefined) {
      out[i] = unread(f === null ? 'read-failed' : 'no-binding')
      return
    }
    if (!f.caps.has(item.cap)) {
      out[i] = unread('no-binding')
      return
    }
    const list = devicesOfCap.get(item.cap) ?? []
    if (!list.includes(item.deviceId)) list.push(item.deviceId)
    devicesOfCap.set(item.cap, list)
  })
  const statuses = new Map<
    string,
    Readonly<Record<string, Readonly<Record<string, unknown>>>> | null
  >()
  await Promise.all(
    [...devicesOfCap].map(async ([cap, deviceIds]) => {
      try {
        statuses.set(
          cap,
          await deviceManager.getDeviceStatusAggregateBatch({ deviceIds, caps: [cap] }),
        )
      } catch (err) {
        statuses.set(cap, null)
        for (const deviceId of deviceIds) {
          logger.warn('readValues: the status read failed — its items answer read-failed', {
            tags: { deviceId },
            meta: { cap, error: errorText(err) },
          })
        }
      }
    }),
  )

  items.forEach((item, i) => {
    if (out[i] !== null || item.cap === undefined || item.path === undefined) return
    const f = facts.get(item.deviceId)
    const batch = statuses.get(item.cap)
    const status = batch?.[String(item.deviceId)]?.[item.cap]
    // A bound cap whose status came back `null` could not be read: that is a failure, not "no value".
    if (
      f === null ||
      f === undefined ||
      batch === null ||
      batch === undefined ||
      status === null ||
      status === undefined
    ) {
      out[i] = unread('read-failed')
      return
    }
    const value = scalarAt(status, item.path)
    if (value === null) {
      out[i] = unread('no-value')
      return
    }
    const quantity = f.quantityOf(item.cap, item.path)
    if (typeof value !== 'number') {
      out[i] = { value, quantity: quantity ?? null, display: null }
      return
    }
    const role = f.info?.role
    const shown = resolveReadingDisplay({
      display: f.info?.display,
      capName: item.cap,
      roleDefault: role === undefined || role === null ? undefined : roleDefaults[role],
      quantity,
      deviceQuantity: f.info?.sourceInfo?.quantity,
    })
    out[i] = {
      value,
      quantity: shown.quantity ?? quantity ?? null,
      display: { unit: shown.unit, precision: shown.precision ?? null },
    }
  })
  return out.map((r) => r ?? unread('read-failed'))
}
