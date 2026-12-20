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
  WIDGET_SERIES_MAX_POINTS,
} from '@dominevo/types'
import type { DeviceManagerPort, ShownDeviceInfo } from '../camera-controls/linked-set.js'
import { errorText } from '../camera-controls/linked-set.js'
import type { ClusterMetricsReader } from './cluster-metrics.js'
import { maskUrlCredentialsDeep } from '../api/trpc/device-config-secret-redaction.js'

type ReadScalar = number | string | boolean

export interface ReadValuesDeps {
  readonly deviceManager: DeviceManagerPort
  /** Whether the caller may see the device (the one gate every tile read is judged by). */
  readonly mayView: (deviceId: number) => boolean
  readonly logger: IScopedLogger
  /** Whether the caller is an administrator: the cluster kinds answer no one else. */
  readonly isAdmin: boolean
  /** The cluster readers behind `node-metric` and `pipeline` (existing providers, no second copy). */
  readonly cluster: ClusterMetricsReader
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
  /** `cap\0path` of every scalar status field the device WIRES: the only fields a read may name. */
  readonly wired: ReadonlySet<string>
  readonly bound: ReadonlySet<string>
  readonly quantityOf: (cap: string, path: string) => ReadingQuantity | undefined
  readonly info: ShownDeviceInfo | null
}

/** An item the device reader answers: it names a device. */
type DeviceReadItem = ReadValueItem & { readonly deviceId: number }

const isClusterItem = (item: ReadValueItem): boolean =>
  item.source === 'node-metric' || item.source === 'pipeline'

/**
 * Every item answered in order. The cluster kinds (`node-metric`, `pipeline`) go to the cluster
 * reader, an administrator only; the rest are device reads.
 */
export async function readValues(
  deps: ReadValuesDeps,
  items: readonly ReadValueItem[],
): Promise<ReadValueResult[]> {
  const out: ReadValueResult[] = new Array<ReadValueResult>(items.length)
  const deviceSlots: number[] = []
  const deviceItems: DeviceReadItem[] = []
  const clusterSlots: number[] = []
  items.forEach((item, i) => {
    if (isClusterItem(item)) {
      clusterSlots.push(i)
    } else if (item.deviceId === undefined) {
      out[i] = unread('no-binding')
    } else {
      deviceSlots.push(i)
      deviceItems.push({ ...item, deviceId: item.deviceId })
    }
  })
  if (clusterSlots.length > 0) {
    const answered = await Promise.all(
      clusterSlots.map((slot) => readClusterItem(deps, items[slot])),
    )
    clusterSlots.forEach((slot, n) => {
      out[slot] = answered[n] ?? unread('read-failed')
    })
  }
  if (deviceItems.length > 0) {
    const answered = await readDeviceValues(deps, deviceItems)
    deviceSlots.forEach((slot, n) => {
      out[slot] = answered[n] ?? unread('read-failed')
    })
  }
  return out
}

async function readClusterItem(
  deps: ReadValuesDeps,
  item: ReadValueItem | undefined,
): Promise<ReadValueResult> {
  if (item === undefined || item.metric === undefined) return unread('no-binding')
  // The cluster is the operator's: anyone else gets the same answer as an unknown device.
  if (!deps.isAdmin) return unread('not-visible')
  const answer =
    item.source === 'node-metric'
      ? await deps.cluster.nodeMetric(item.nodeId, item.metric)
      : await deps.cluster.pipelineMetric(item.metric)
  if (answer.status === 'failed') return unread(answer.reason)
  return {
    value: answer.value,
    quantity: null,
    display: { unit: answer.unit, precision: answer.precision },
    ...(answer.series === undefined
      ? {}
      : { series: answer.series.slice(-WIDGET_SERIES_MAX_POINTS) }),
  }
}

async function readDeviceValues(
  deps: ReadValuesDeps,
  items: readonly DeviceReadItem[],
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
  const boundOf = new Map<number, ReadonlySet<string>>()
  if (wanted.length > 0) {
    try {
      for (const row of await deviceManager.getBindingsBatch({
        deviceIds: wanted,
      })) {
        boundOf.set(row.deviceId, new Set(row.entries.map((e) => e.capName)))
      }
    } catch (err) {
      logger.warn('readValues: the bindings could not be read — every item answers read-failed', {
        meta: { error: errorText(err), devices: wanted.length },
      })
    }
  }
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
          const [wireable, info] = await Promise.all([
            deviceManager.getWireableFields({ deviceId }),
            deviceManager.getDevice({ deviceId }),
          ])
          const quantities = new Map<string, ReadingQuantity>()
          const wired = new Set<string>()
          for (const entry of wireable.caps) {
            for (const field of entry.fields) {
              if (field.item === true) continue
              wired.add(`${entry.cap}\u0000${field.path}`)
              if (field.quantity !== undefined)
                quantities.set(`${entry.cap}\u0000${field.path}`, field.quantity)
            }
          }
          facts.set(deviceId, {
            wired,
            bound: boundOf.get(deviceId) ?? new Set<string>(),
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
    if (
      item.path === undefined ||
      !f.bound.has(item.cap) ||
      !f.wired.has(`${item.cap}\u0000${item.path}`)
    ) {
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
          await deviceManager.getDeviceStatusAggregateBatch({
            deviceIds,
            caps: [cap],
          }),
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
    const value = scalarAt(maskUrlCredentialsDeep(status), item.path)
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
