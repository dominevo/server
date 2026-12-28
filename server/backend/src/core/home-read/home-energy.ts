/** The energy of `home-read` (planning#1665): what the system of the home reports about today. */
import {
  DeviceType,
  type EnergySystemStatus,
  EnergySystemStatusSchema,
  type HomeAnswer,
  type HomeLabel,
} from '@dominevo/types'
import {
  answer,
  type NotRead,
  notRead,
  oldReading,
  reported,
  rounded,
  sentences,
  unreadOf,
} from './home-answer.js'
import { devicesHaving, knownNames } from './home-devices.js'
import { type DeviceRead, readStatuses } from './home-statuses.js'
import type { HomeReads } from './ports.js'

export const ENERGY_CAP = 'energy-system'

interface Source {
  readonly name: string
  readonly status: EnergySystemStatus | null
  readonly unread: NotRead | null
}

function sourceOf(read: DeviceRead, nowMs: number): Source {
  const { name } = read.device
  const missing = notRead(read, ENERGY_CAP)
  if (missing !== null) return { name, status: null, unread: missing }
  const status = EnergySystemStatusSchema.safeParse(read.statuses[ENERGY_CAP])
  return status.success
    ? { name, status: status.data, unread: oldReading(name, status.data.lastFetchedAt, nowMs) }
    : { name, status: null, unread: { name, reason: 'no_answer', sinceMs: null } }
}

/** The figures of the parts this system has; `null` = it has the part and does not say. */
function figuresOf({ house, solar, grid, storage }: EnergySystemStatus) {
  const figures: (readonly [HomeLabel, number | null, string])[] = []
  if (house) {
    figures.push(
      ['house_today', rounded(house.todayKwh, 1), 'kWh'],
      ['house_now', rounded(house.powerW), 'W'],
    )
  }
  if (solar) {
    figures.push(
      ['solar_today', rounded(solar.todayKwh, 1), 'kWh'],
      ['solar_now', rounded(solar.powerW), 'W'],
    )
  }
  if (grid) {
    figures.push(
      ['grid_import_today', rounded(grid.importTodayKwh, 1), 'kWh'],
      ['grid_export_today', rounded(grid.exportTodayKwh, 1), 'kWh'],
    )
  }
  if (storage) figures.push(['battery_charge', rounded(storage.stateOfChargePct), '%'])
  return figures
}

export async function homeEnergy(reads: HomeReads, nowMs: number): Promise<HomeAnswer> {
  const systems = await devicesHaving(reads, [ENERGY_CAP], [DeviceType.EnergySystem])
  if (systems.length === 0) {
    return answer({ count: 0, hint: 'No energy system is set up in this home.' })
  }
  const read = await readStatuses(
    reads,
    systems.map((device) => ({ device, caps: [ENERGY_CAP] })),
  )
  const sources = read.map((one) => sourceOf(one, nowMs))
  const answered = sources.filter((source) => source.status !== null)
  const used = answered.find((source) => source.unread === null) ?? answered[0]
  const unread = sources.map((source) => source.unread)
  if (!used?.status) {
    return answer({
      count: 0,
      hint: 'There is an energy system, but it could not be read right now.',
      unread: unreadOf(unread, nowMs),
    })
  }
  const place = used.name
  const others = answered.filter((source) => source !== used).map((source) => source.name)
  const alsoHere = others.length > 0 && `Not included: ${knownNames(others)}.`
  const figures = figuresOf(used.status)
  const values = reported(figures)
  if (values.length === 0) {
    const silent: NotRead = { name: place, reason: 'not_reported', sinceMs: null }
    return answer({
      place,
      hint: sentences('It reports nothing right now.', alsoHere),
      unread: unreadOf(
        sources.map((source) => (source === used ? silent : source.unread)),
        nowMs,
      ),
    })
  }
  const missing = figures.filter(([, value]) => value === null).map(([label]) => label)
  return answer({
    place,
    block: { type: 'values', values },
    hint: sentences(
      missing.length > 0 && `Not reported: ${missing.join(', ')}.`,
      used.unread !== null && 'These are not the figures of now: see since when.',
      alsoHere,
    ),
    unread: unreadOf(unread, nowMs),
  })
}
