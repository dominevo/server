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
  offeredFieldsOf,
  type OfferedFields,
  offeredKey,
  offeredValue,
  resolveReadingDisplay,
  type IScopedLogger,
  type CapCaller,
  type ReadValueItem,
  type ReadValueReason,
  type ReadValueResult,
  type RoleDisplayDefault,
  WIDGET_SERIES_MAX_POINTS,
} from '@dominevo/types'
import type { DeviceManagerPort, ShownDeviceInfo } from '../camera-controls/linked-set.js'
import { errorText } from '../camera-controls/linked-set.js'
import type { ClusterMetricsReader } from './cluster-metrics.js'
import type { TodayExtremesReader } from './today-extremes.js'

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
  /** Today's minimum and maximum of a value this read has answered. */
  readonly today: TodayExtremesReader
  /** Who asks: what the history is read as. */
  readonly caller: CapCaller
}

const unread = (reason: ReadValueReason): ReadValueResult => ({
  value: null,
  quantity: null,
  display: null,
  reason,
})

function scalarOf(value: unknown): ReadScalar | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  return typeof value === 'string' || typeof value === 'boolean' ? value : null
}

/** What one device contributes: its bound caps, quantities and display rule. */
interface DeviceFacts {
  /** The only fields a read may name. */
  readonly offered: OfferedFields
  readonly bound: ReadonlySet<string>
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
  // Side by side: a cluster item that is slow is bounded, and no device value waits behind it.
  const [clusterAnswers, deviceAnswers] = await Promise.all([
    Promise.all(clusterSlots.map((slot) => readClusterItem(deps, items[slot]))),
    deviceItems.length === 0 ? [] : readDeviceValues(deps, deviceItems),
  ])
  clusterSlots.forEach((slot, n) => {
    out[slot] = clusterAnswers[n] ?? unread('read-failed')
  })
  deviceSlots.forEach((slot, n) => {
    out[slot] = deviceAnswers[n] ?? unread('read-failed')
  })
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
          facts.set(deviceId, {
            offered: offeredFieldsOf(wireable),
            bound: boundOf.get(deviceId) ?? new Set<string>(),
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
      !f.offered.has(offeredKey(item.cap, item.path))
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
    const value = scalarOf(offeredValue(status, item.cap, item.path, f.offered))
    if (value === null) {
      out[i] = unread('no-value')
      return
    }
    const quantity = f.offered.get(offeredKey(item.cap, item.path))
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
  return Promise.all(out.map((r, i) => withToday(deps, items[i], r ?? unread('read-failed'))))
}

/**
 * The day beside a number that was just answered to this caller, and to nothing else: what is not
 * visible, not offered or not read keeps the answer it has, and the history is not asked about it.
 */
async function withToday(
  { today, caller }: Pick<ReadValuesDeps, 'today' | 'caller'>,
  item: DeviceReadItem | undefined,
  result: ReadValueResult,
): Promise<ReadValueResult> {
  if (item?.today !== true || item.cap === undefined || item.path === undefined) return result
  if (typeof result.value !== 'number') return result
  const day = await today.read(caller, item.deviceId, item.cap, item.path, result.value)
  return { ...result, today: day }
}
