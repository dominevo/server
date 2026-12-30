import type { DeviceHistorySeriesInfo, DeviceTile } from '@dominevo/types'
import { expect, it } from 'vitest'
import { reading, text, tile } from '../../__fixtures__/tiles'
import { readingOfTile } from '../../model/tile-reading'
import { chosenSeries } from '../use-day-series'

const sensor = (role: string, stateText: string, value: string | null = null): DeviceTile => ({
  ...reading(101, 'temperature', 'Sensor', stateText),
  role,
  value: value === null ? null : text(value),
})

it.each([
  [sensor('temperature', '21,4°'), 'cap:temperature-sensor.temperature', 21.4],
  [sensor('temperature', '-3°', '-3 °C'), 'cap:temperature-sensor.temperature', -3],
  [sensor('humidity', '58%'), 'cap:humidity-sensor.humidity', 58],
  [sensor('ambient', '58%'), 'cap:humidity-sensor.humidity', 58],
  [sensor('pressure', '1013 hPa'), 'cap:pressure-sensor.pressure', 1013],
  [sensor('numeric', '43.5 %'), 'cap:numeric-sensor.value', 43.5],
])('%o is a recorded reading', (one, key, value) => {
  expect(readingOfTile(one)).toEqual({ key, value })
})

it('is the measured temperature of a thermostat, never its target', () => {
  const heating = tile(101, {
    kind: 'climate',
    role: 'climate',
    state: 'heating',
    value: text('20.5 °C'),
    thermal: { current: 20.5, target: 22, targetRange: null, unit: '°C' },
  })
  expect(readingOfTile(heating)).toEqual({ key: 'cap:climate-control.currentTemp', value: 20.5 })
  expect(readingOfTile({ ...heating, value: text('22 °C') })).toBeNull()
})

it.each([
  ['a chosen value of another unit', sensor('temperature', '21.4°', '80 %')],
  ['a chosen value of an ambient sensor', sensor('ambient', '21.4°', '80%')],
  ['a temperature on a numeric sensor', sensor('numeric', '21.4°')],
  ['a word', sensor('temperature', 'Open')],
  ['a dash', sensor('temperature', '—')],
  ['an unknown state', { ...sensor('temperature', '21.4°'), state: 'unknown' }],
  ['a door', tile(101, { kind: 'sensor-binary', role: 'contact', stateText: text('Closed') })],
])('%s is none that can be told', (_name, one) => {
  expect(readingOfTile(one)).toBeNull()
})

const kept = (
  key: string,
  over: Partial<DeviceHistorySeriesInfo> = {},
): DeviceHistorySeriesInfo => ({
  key,
  scope: '',
  kind: 'gauge',
  unit: null,
  values: null,
  displayName: key,
  firstTs: 0,
  lastTs: 0,
  source: 'cap',
  ...over,
})
const BATTERY = kept('cap:battery.level')
const HUMIDITY = kept('cap:humidity-sensor.humidity')
const TEMPERATURE = kept('cap:temperature-sensor.temperature')
const ALL = [BATTERY, HUMIDITY, TEMPERATURE]

it('draws what was chosen, then what is shown, then what the card of the device trends', () => {
  expect(chosenSeries(ALL, BATTERY.key, TEMPERATURE.key)).toBe(BATTERY)
  expect(chosenSeries(ALL, undefined, HUMIDITY.key)).toBe(HUMIDITY)
  expect(chosenSeries(ALL, undefined, null)).toBe(TEMPERATURE)
  expect(chosenSeries([BATTERY], undefined, TEMPERATURE.key)).toBe(BATTERY)
  // A chosen reading that is not kept any more is not replaced by another.
  expect(chosenSeries([BATTERY], 'gone', TEMPERATURE.key)).toBeUndefined()
  expect(chosenSeries([kept('cap:contact.open', { kind: 'boolean' })], undefined, null)).toBe(
    undefined,
  )
})
