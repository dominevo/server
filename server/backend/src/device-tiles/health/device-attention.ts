/**
 * What needs a hand among the devices one person sees (planning#1667): low batteries, consumables
 * and devices offline. Judged by `device-health` in `@dominevo/types`, on state the hub holds. Everything here, the totals and the unread counts
 * included, is counted over `sees` alone. Pure.
 */
import {
  batteryReadingOf,
  type CatalogLookup,
  consumableVerdict,
  deriveBatteryBand,
  type DeviceAttention,
  type DeviceAttentionFamily,
  type DeviceAttentionFamilyId,
  type DeviceAttentionRow,
  deviceLivenessVerdict,
  isAccessoryParent,
  isStructuralContainerType,
  isWearItem,
  KeyedLabelShape,
  keyedLabelText,
  NC_CONSUMABLE_LOW_PERCENT_DEFAULT,
  type NcStandingState,
  type SystemWidgetWord,
} from '@dominevo/types'
import { z } from 'zod'
import type { SectionDevice } from '../../camera-controls/linked-set.js'
import type { FleetSnapshot } from '../fleet-snapshot.js'
import { widgetText } from './widget-text.js'

export type AttentionFleet = Pick<FleetSnapshot, 'devices' | 'roomOf' | 'bound' | 'lastState'>

export interface AttentionInput {
  /** `null` = the house could not be read. */
  readonly fleet: AttentionFleet | null
  readonly sees: (deviceId: number) => boolean
  /** The person may mark a consumable as replaced: only they are told which ones can be. */
  readonly mayReset?: boolean | undefined
  /** The open episodes and the cluster's threshold; `null` = they could not be read. */
  readonly standing: NcStandingState | null
  readonly families: readonly DeviceAttentionFamilyId[]
  readonly batteryPercent?: number | undefined
  readonly limit: number
  readonly lookup: CatalogLookup
  readonly now: number
}

const UNREAD: JudgedFamily = { family: { state: 'unread' }, judged: 0 }

/** A family, with how many of its things were judged at all: none wrong of none read is no all-clear. */
export interface JudgedFamily {
  readonly family: DeviceAttentionFamily
  readonly judged: number
}
export type JudgedFamilies = Readonly<Record<DeviceAttentionFamilyId, JudgedFamily | null>>

interface Found {
  /** How many were read and judged; a device without the matter counts nowhere. */
  readonly judged: number
  readonly unread: number
  readonly rows: readonly DeviceAttentionRow[]
}
/** One device's part of a family. */
type Judge = (device: SectionDevice) => Found
const NOTHING: Found = { judged: 0, unread: 0, rows: [] }
const NOT_TOLD: Found = { judged: 0, unread: 1, rows: [] }
const GOOD: Found = { judged: 1, unread: 0, rows: [] }
const wrong = (row: DeviceAttentionRow): Found => ({ judged: 1, unread: 0, rows: [row] })
const togetherOf = (found: readonly Found[]): Found => ({
  judged: found.reduce((sum, { judged }) => sum + judged, 0),
  unread: found.reduce((sum, { unread }) => sum + unread, 0),
  rows: found.flatMap(({ rows }) => rows),
})

const ItemSchema = z.object({
  key: z.string(),
  label: z.string(),
  ...KeyedLabelShape,
  level: z.number().nullable().catch(null),
  status: z.string().nullish().catch(null),
  kind: z.string().optional().catch(undefined),
  resettable: z.boolean().optional().catch(undefined),
})
type Item = z.infer<typeof ItemSchema>
const ItemsSchema = z.object({ items: z.array(z.unknown()) })

const LivenessSchema = z.object({
  online: z.boolean(),
  lastChangedAt: z.number(),
  unknown: z.boolean().optional(),
  presumed: z.boolean().optional(),
})

export function deviceAttention(input: AttentionInput): DeviceAttention['families'] {
  const { batteries, consumables, offline } = judgedFamilies(input)
  return {
    batteries: batteries?.family ?? null,
    consumables: consumables?.family ?? null,
    offline: offline?.family ?? null,
  }
}

export function judgedFamilies(input: AttentionInput): JudgedFamilies {
  const { fleet, families } = input
  const family = (
    id: DeviceAttentionFamilyId,
    read: (fleet: AttentionFleet) => JudgedFamily,
  ): JudgedFamily | null => {
    if (!families.includes(id)) return null
    return fleet === null ? UNREAD : read(fleet)
  }
  return {
    batteries: family('batteries', (house) => batteriesOf(house, input)),
    consumables: family('consumables', (house) => consumablesOf(house, input)),
    offline: family('offline', (house) => offlineOf(house, input)),
  }
}

/** The family over every device the person sees: the total is counted before the bound. */
function familyOf(
  fleet: AttentionFleet,
  { sees, limit }: AttentionInput,
  threshold: number | null,
  judge: Judge,
  order: (a: DeviceAttentionRow, b: DeviceAttentionRow) => number,
): JudgedFamily {
  const { judged, unread, rows } = togetherOf(
    [...fleet.devices.values()].filter(({ id }) => sees(id)).map(judge),
  )
  return {
    judged,
    family: {
      state: 'read',
      threshold,
      total: rows.length,
      unread,
      rows: rows.toSorted((a, b) => order(a, b) || byName(a, b)).slice(0, limit),
    },
  }
}

const byName = (a: DeviceAttentionRow, b: DeviceAttentionRow): number =>
  a.name.localeCompare(b.name) ||
  a.deviceId - b.deviceId ||
  (a.item?.key ?? '').localeCompare(b.item?.key ?? '')

/** A verdict is as bad as it gets; `low` is as bad as its number is small. */
const badness = ({ word, level }: DeviceAttentionRow): number =>
  word !== 'low' || level === null ? -1 : level.value
const lowestFirst = (a: DeviceAttentionRow, b: DeviceAttentionRow): number =>
  badness(a) - badness(b)
const longestFirst = (a: DeviceAttentionRow, b: DeviceAttentionRow): number =>
  (a.since ?? 0) - (b.since ?? 0)

function rowOf(
  fleet: AttentionFleet,
  { sees }: AttentionInput,
  device: SectionDevice,
  what: Pick<DeviceAttentionRow, 'item' | 'level' | 'word' | 'since'>,
): DeviceAttentionRow {
  const parentId = device.parentDeviceId
  const parent =
    typeof parentId === 'number' && sees(parentId) ? fleet.devices.get(parentId)?.name : undefined
  const place = fleet.roomOf(device.id, sees) ?? parent ?? null
  return {
    deviceId: device.id,
    name: widgetText(device.name),
    place: place === null ? null : widgetText(place),
    ...what,
  }
}

const percent = (value: number): DeviceAttentionRow['level'] => ({
  value: Math.round(value),
  unit: '%',
})

function batteriesOf(fleet: AttentionFleet, input: AttentionInput): JudgedFamily {
  const { standing } = input
  const threshold = input.batteryPercent ?? standing?.batteryLowPercent
  // The threshold is the operator's: a guessed one would make up a count.
  if (threshold === undefined) return UNREAD
  const episodes = new Map(
    // An episode is of the operator's threshold: at another one it says nothing.
    threshold === standing?.batteryLowPercent
      ? (standing.batteries ?? []).map(({ deviceId, since }) => [deviceId, since])
      : [],
  )
  const judge: Judge = (device) => {
    if (!fleet.bound(device.id).has('battery')) return NOTHING
    const slice = fleet.lastState(device.id, 'battery')
    const reading = slice === null ? null : batteryReadingOf(slice)
    if (reading === null) return NOT_TOLD
    const since = episodes.get(device.id)
    const band = deriveBatteryBand({
      reading,
      thresholdPercent: threshold,
      ...(since !== undefined ? { previous: 'low' as const } : {}),
    })
    if (band === null) return NOT_TOLD
    if (band === 'normal') return GOOD
    const level = reading.binary === true ? null : percent(reading.percentage)
    const row = rowOf(fleet, input, device, {
      item: null,
      level,
      word: 'low',
      since: since ?? null,
    })
    return wrong(row)
  }
  return familyOf(fleet, input, threshold, judge, lowestFirst)
}

function consumablesOf(fleet: AttentionFleet, input: AttentionInput): JudgedFamily {
  const threshold = NC_CONSUMABLE_LOW_PERCENT_DEFAULT
  const key = (deviceId: number, item: string): string => JSON.stringify([deviceId, item])
  const episodes = new Map(
    (input.standing?.consumables ?? [])
      .filter(({ thresholdPercent }) => thresholdPercent === threshold)
      .map((open) => [key(open.deviceId, open.key), open.since]),
  )
  const judge: Judge = (device) => {
    if (!fleet.bound(device.id).has('consumables')) return NOTHING
    const slice = ItemsSchema.safeParse(fleet.lastState(device.id, 'consumables'))
    if (!slice.success) return NOT_TOLD
    const items = slice.data.items.map((raw): Found => {
      const parsed = ItemSchema.safeParse(raw)
      if (!parsed.success) return NOT_TOLD
      const item = parsed.data
      const since = episodes.get(key(device.id, item.key))
      const verdict = consumableVerdict({
        item,
        thresholdPercent: threshold,
        ...(since !== undefined ? { previous: 'low' as const } : {}),
      })
      if (verdict === null) return NOT_TOLD
      if (verdict === 'normal') return GOOD
      const row = rowOf(fleet, input, device, {
        item: {
          key: item.key,
          name: widgetText(keyedLabelText(item.label, item, input.lookup)),
          ...(input.mayReset === true && item.resettable !== undefined
            ? { resettable: item.resettable }
            : {}),
        },
        level: item.level === null ? null : percent(item.level),
        word: verdict === 'full' ? 'full' : lowWord(item),
        since: since ?? null,
      })
      return wrong(row)
    })
    return togetherOf(items)
  }
  return familyOf(fleet, input, threshold, judge, lowestFirst)
}

function lowWord(item: Item): SystemWidgetWord {
  if (item.status === 'empty' || (item.level !== null && item.level < 0.5)) return 'empty'
  return isWearItem(item) && item.status === 'replace' ? 'replace' : 'low'
}

function offlineOf(fleet: AttentionFleet, input: AttentionInput): JudgedFamily {
  const judge: Judge = (device) => {
    if (isAccessoryParent(device.parentDeviceId)) return NOTHING
    // Reachability alone decides, as for the notification: a battery device that sleeps stays
    // online, and one that left while asleep is offline whatever its last battery state says.
    const slice = fleet.lastState(device.id, 'device-status')
    // A container only groups its children: it is reachable or not through them.
    if (slice === null && isStructuralContainerType(device.type)) return NOTHING
    const reading = LivenessSchema.safeParse(slice)
    const verdict = deviceLivenessVerdict(reading.success ? reading.data : null, input.now)
    if (verdict === null || !reading.success) return NOT_TOLD
    if (verdict === 'online') return GOOD
    const since = reading.data.lastChangedAt
    const what = {
      item: null,
      level: null,
      word: 'offline',
      since: since > 0 ? since : null,
    } as const
    return wrong(rowOf(fleet, input, device, what))
  }
  return familyOf(fleet, input, null, judge, longestFirst)
}
