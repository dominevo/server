import { DeviceType } from '@dominevo/types'
import { isEcowittGroupType } from './ecowitt-mapping.js'
import { isBorrowedReadingSensorId, isStationReadingSensorId } from './station-reading.js'
import { configDeviceGroup, sensorKeyOf, sensorOwnerOf } from './ecowitt-sensor-groups.js'

/** One persisted device of this addon, as the cleanup reads it. */
export interface DuplicateScanRow {
  readonly id: number
  readonly type: DeviceType
  readonly parentDeviceId: number | null
  readonly config: Record<string, unknown>
}

function str(config: Record<string, unknown>, key: string): string | null {
  const v = config[key]
  return typeof v === 'string' && v.length > 0 ? v : null
}

/**
 * Sensors minted under the `gateway` group Container (id `gateway:<key>`) that are the SAME reading
 * as a hardware-owned child (`<hw>:<key>`) of the weather-station / CH1 Container of the same
 * gateway. Early snapshots carry no
 * model for a sensor, which nodewitt classifies as `gateway`, so a weather-station reading was
 * once minted under the gateway Container as well; the live readings reach only the sensor under
 * its own group. Only a duplicate is returned: a sensor that exists nowhere else is the
 * gateway's own and is never touched. `scanned` is the number of sensor children seen, so a
 * caller can tell "nothing to remove" from "children not spawned yet".
 */
export function findDuplicateGatewaySensors(rows: readonly DuplicateScanRow[]): {
  readonly duplicates: readonly number[]
  readonly scanned: number
} {
  const containers = new Map<number, { gatewayId: string; gateway: boolean }>()
  for (const row of rows) {
    if (!isEcowittGroupType(row.type)) continue
    const gatewayId = str(row.config, 'gatewayId')
    if (gatewayId === null) continue
    containers.set(row.id, {
      gatewayId,
      gateway: configDeviceGroup(row.config) === 'gateway',
    })
  }
  const ownedElsewhere = new Set<string>()
  const underGateway: Array<{ id: number; key: string }> = []
  let scanned = 0
  for (const row of rows) {
    if (row.type !== DeviceType.Sensor || row.parentDeviceId === null) continue
    const container = containers.get(row.parentDeviceId)
    const sensorId = str(row.config, 'sensorId')
    if (container === undefined || sensorId === null) continue
    scanned += 1
    const key = `${container.gatewayId}\u0000${sensorKeyOf(sensorId)}`
    const owner = sensorOwnerOf(sensorId)
    if (container.gateway) {
      if (owner === 'gateway') underGateway.push({ id: row.id, key })
    } else if (owner !== 'gateway' && owner !== '') ownedElsewhere.add(key)
  }
  return {
    duplicates: underGateway.filter((s) => ownedElsewhere.has(s.key)).map((s) => s.id),
    scanned,
  }
}

/** The outcome of one retire scan over the children the station's slice replaces. */
export interface StationReadingChildren {
  /** Devices to retire: the station carries their reading. */
  readonly retired: readonly number[]
  /** Sensor ids of the children kept until the station carries their reading. */
  readonly waiting: readonly string[]
}

/**
 * Sensor children of a weather-station Container whose reading the station now supplies on its
 * own slice (with history). They are retired once, through the normal device removal. Only a
 * child whose sensor id the station reading table knows is returned: a battery or lightning
 * child of the same Container stays. The same reading minted under the gateway Container of a
 * gateway that has a station is retired too (nothing else carries it); a gateway without a
 * station keeps its readings.
 *
 * `supplied` says whether the station carries the reading of a sensor id NOW. A child whose reading
 * it does not carry is `waiting`, not retired: an empty or failed poll must never remove a device.
 */
export function findStationReadingChildren(
  rows: readonly DuplicateScanRow[],
  supplied: (sensorId: string) => boolean,
): StationReadingChildren {
  const stations = new Set<number>()
  const stationGateways = new Set<string>()
  for (const row of rows) {
    if (!isEcowittGroupType(row.type)) continue
    if (configDeviceGroup(row.config) !== 'weather-station') continue
    stations.add(row.id)
    const gatewayId = str(row.config, 'gatewayId')
    if (gatewayId !== null) stationGateways.add(gatewayId)
  }
  // A gateway Container's station reading is retired only when its gateway has a station.
  const retiring = new Set<number>(stations)
  const gatewayContainers = new Set<number>()
  for (const row of rows) {
    if (!isEcowittGroupType(row.type) || configDeviceGroup(row.config) !== 'gateway') continue
    const gatewayId = str(row.config, 'gatewayId')
    if (gatewayId !== null && stationGateways.has(gatewayId)) {
      retiring.add(row.id)
      gatewayContainers.add(row.id)
    }
  }
  const retired: number[] = []
  const waiting: string[] = []
  for (const row of rows) {
    if (row.type !== DeviceType.Sensor || row.parentDeviceId === null) continue
    if (!retiring.has(row.parentDeviceId)) continue
    const sensorId = str(row.config, 'sensorId')
    if (sensorId === null || !isStationReadingSensorId(sensorId)) continue
    // A borrowed reading (the console's barometer, the black globe) keeps its own device.
    if (gatewayContainers.has(row.parentDeviceId) && isBorrowedReadingSensorId(sensorId)) continue
    if (supplied(sensorId)) retired.push(row.id)
    else waiting.push(sensorId)
  }
  return { retired, waiting }
}

/** The weather station among the rows of one gateway; null when it has none. */
export function findWeatherStationId(rows: readonly DuplicateScanRow[]): number | null {
  const station = rows.find(
    (row) => isEcowittGroupType(row.type) && configDeviceGroup(row.config) === 'weather-station',
  )
  return station?.id ?? null
}

/** A persisted row as far as the restore-time scan needs it. */
export interface RestoredRow {
  readonly config: Record<string, unknown>
}

/** The distinct gateways the restored rows belong to, so the retire scan can run per gateway. */
export function restoredGatewayKeys(rows: readonly RestoredRow[]): readonly string[] {
  const keys = new Set<string>()
  for (const row of rows) {
    const key = str(row.config, 'gatewayId')
    if (key !== null) keys.add(key)
  }
  return [...keys]
}
