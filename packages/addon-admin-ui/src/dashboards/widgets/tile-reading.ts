/** Which recorded reading the value of a tile is, and its number. Pure. */
import { type DeviceTile, tileLeadsWithMeasured } from '@dominevo/types'
import { withUnit } from './tenths'

/** A reading by its key in the history, with the number the tile says of it. */
export interface TileReading {
  readonly key: string
  readonly value: number
}

interface Series {
  readonly key: string
  readonly unit: string | null
}

const TEMPERATURE: Series = { key: 'cap:temperature-sensor.temperature', unit: '°C' }
const HUMIDITY: Series = { key: 'cap:humidity-sensor.humidity', unit: '%' }

/** What the main reading of a sensor is recorded as, by the role of its tile. */
const OF_ROLE: Readonly<Record<string, Series>> = {
  temperature: TEMPERATURE,
  humidity: HUMIDITY,
  illuminance: { key: 'cap:ambient-light-sensor.illuminance', unit: 'lx' },
  pressure: { key: 'cap:pressure-sensor.pressure', unit: 'hPa' },
  power: { key: 'cap:power-meter.power', unit: 'W' },
  voltage: { key: 'cap:power-meter.voltage', unit: 'V' },
  current: { key: 'cap:power-meter.current', unit: 'A' },
  battery: { key: 'cap:battery.level', unit: '%' },
}

const OF_THERMAL: Readonly<Record<string, string>> = {
  climate: 'cap:climate-control.currentTemp',
  'water-heater': 'cap:water-heater.currentTemp',
}

const NUMERIC = 'cap:numeric-sensor.value'

const NUMBER_THEN_UNIT = /^(-?\d+(?:[.,]\d+)?)(\s*)(\D*)$/

/** A tile writes "21.4°" and "21.4 °C". */
const isUnit = (written: string, unit: string | null): boolean =>
  written === (unit ?? '') || (written === '°' && unit === '°C')

/**
 * Null when it cannot be told: the person may have chosen another value for the tile, and the unit
 * then says so. Better no range than the range of something else.
 */
export function readingOfTile(tile: DeviceTile): TileReading | null {
  if (tile.state === 'unknown' || tile.state === 'offline') return null
  const thermalKey = OF_THERMAL[tile.kind]
  const measured = tile.thermal?.current ?? null
  if (thermalKey !== undefined && measured !== null && tileLeadsWithMeasured(tile)) {
    return { key: thermalKey, value: measured }
  }
  if (tile.kind !== 'sensor-measurement') return null
  const [, number, space, unit] = NUMBER_THEN_UNIT.exec((tile.value ?? tile.stateText).text) ?? []
  if (number === undefined || unit === undefined) return null
  const value = Number(number.replace(',', '.'))
  if (tile.role === 'numeric') {
    // Its unit is the choice of the device; one glued to the number is of a temperature or a humidity.
    return tile.value === null && (unit === '' || space !== '') ? { key: NUMERIC, value } : null
  }
  // An ambient sensor says the first of the two it has.
  const ambient = tile.role === 'ambient' && tile.value === null ? [TEMPERATURE, HUMIDITY] : []
  const own = OF_ROLE[tile.role]
  const series = [...(own ? [own] : []), ...ambient].find((one) => isUnit(unit, one.unit))
  return series ? { key: series.key, value } : null
}

/** A sensor says its reading as its state, anything else beside it. */
export function currentReading(tile: DeviceTile): string | null {
  if (tile.state === 'unknown') return null
  if (tile.value) return tile.value.text
  return tile.kind === 'sensor-measurement' ? tile.stateText.text : null
}

/** With room for one thing in large, a device says its state where it has no reading. */
export const currentState = (tile: DeviceTile): string | null =>
  currentReading(tile) ?? (tile.state === 'unknown' ? null : tile.stateText.text)

/** The value a chart is about, and the recorded reading it is of. */
export interface ChartedReading {
  readonly now: string | null
  readonly shown: TileReading | null
}

/** Of a thermostat the temperature it measures, whatever its tile leads with: never the one asked of it. */
export function chartedReadingOf(tile: DeviceTile, language: string): ChartedReading {
  const key = OF_THERMAL[tile.kind]
  if (key === undefined) return { now: currentState(tile), shown: readingOfTile(tile) }
  if (tile.state === 'unknown') return { now: null, shown: null }
  const measured = tile.thermal?.current ?? null
  return {
    now: withUnit(measured, tile.thermal?.unit ?? null, language),
    shown: measured === null ? null : { key, value: measured },
  }
}
