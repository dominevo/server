/** The weather station as the gateway's live sensors describe it: its slice and its hardware. */
import type { Sensor } from '@apocaliss92/nodewitt'
import { deviceGroupForSensor } from './ecowitt-mapping.js'
import { sensorOwnerOf } from './ecowitt-sensor-groups.js'
import {
  isBorrowedReadingSensorId,
  mainStationSensorId,
  type StationSensorSample,
  type StationSliceResult,
  stationSliceWithBorrowed,
} from './station-reading.js'

/** The sensors of the station's own group. */
function stationSensors(live: readonly Sensor[]): readonly Sensor[] {
  return live.filter((s) => deviceGroupForSensor(s.category, s.channel) === 'weather-station')
}

function toSample(sensor: Sensor): StationSensorSample {
  return {
    id: sensor.id,
    quantity: String(sensor.quantity),
    name: sensor.name,
    value: typeof sensor.value === 'number' && Number.isFinite(sensor.value) ? sensor.value : null,
    unit: typeof sensor.unit === 'string' ? sensor.unit : '',
    lastUpdated: sensor.lastUpdated > 0 ? sensor.lastUpdated : Date.now(),
  }
}

/** The station slice of one gateway's live sensors. */
export function stationFromLive(live: readonly Sensor[]): StationSliceResult {
  const own = stationSensors(live)
  const borrowed = live.filter((s) => !own.includes(s) && isBorrowedReadingSensorId(s.id))
  return stationSliceWithBorrowed(own.map(toSample), borrowed.map(toSample))
}

/** A sensor of the station's main hardware, whose battery is the station's; null when none is known. */
export function mainStationSensor(live: readonly Sensor[]): Sensor | null {
  const own = stationSensors(live)
  const id = mainStationSensorId(own.map(toSample))
  return own.find((s) => s.id === id) ?? null
}

/** True when the station itself carries the battery of this sensor's hardware. */
export function isMainStationHardware(sensor: Sensor, live: readonly Sensor[]): boolean {
  if (deviceGroupForSensor(sensor.category, sensor.channel) !== 'weather-station') return false
  const main = mainStationSensor(live)
  return main !== null && sensorOwnerOf(main.id) === sensorOwnerOf(sensor.id)
}
