import { describe, expect, it } from 'vitest'
import {
  isStationReadingSensorId,
  mainStationSensorId,
  stationSupplies,
  stationSliceWithBorrowed,
  stationSliceFromSensors,
  type StationSensorSample,
} from '../station-reading.js'

function sensor(
  partial: Pick<StationSensorSample, 'id' | 'quantity' | 'value' | 'unit'> & {
    readonly name?: string
    readonly lastUpdated?: number
  },
): StationSensorSample {
  return {
    name: partial.name,
    lastUpdated: partial.lastUpdated ?? 1_700_000_000_000,
    ...partial,
  }
}

describe('stationSliceFromSensors', () => {
  it('fills the outdoor readings and leaves what the station does not report null', () => {
    const { status, refused } = stationSliceFromSensors([
      sensor({
        id: '8E:tempf',
        quantity: 'temperature',
        value: 68,
        unit: '°F',
      }),
      sensor({ id: '8E:humidity', quantity: 'humidity', value: 55, unit: '%' }),
      sensor({
        id: '8E:windgustmph',
        quantity: 'wind_speed',
        value: 10,
        unit: 'mph',
        name: 'Wind Gust',
      }),
      sensor({
        id: '8E:dewpointf',
        quantity: 'temperature',
        value: 50,
        unit: '°F',
        name: 'Dewpoint',
      }),
    ])
    expect(refused).toEqual([])
    expect(status.temperature).toBeCloseTo(20, 0)
    expect(status.humidity).toBe(55)
    expect(status.windGust).toBeGreaterThan(0)
    expect(status.dewPoint).toBeCloseTo(10, 0)
    expect(status.pressure).toBeNull()
    expect(status.windSpeed).toBeNull()
    expect(status.rainRate).toBeNull()
    expect(status.rainDaily).toBeNull()
    expect(status.rainEvent).toBeNull()
    expect(status.uv).toBeNull()
    expect(status.solarRadiation).toBeNull()
    expect(status.windBearing).toBeNull()
    expect(status.lastFetchedAt).toBe(1_700_000_000_000)
  })

  it('prefers relative pressure over absolute', () => {
    const { status } = stationSliceFromSensors([
      sensor({
        id: 'gw:baromabsin',
        quantity: 'pressure',
        value: 1000,
        unit: 'hPa',
      }),
      sensor({
        id: 'gw:baromrelin',
        quantity: 'pressure',
        value: 1013,
        unit: 'hPa',
      }),
    ])
    expect(status.pressure).toBe(1013)
  })

  it('does not turn a missing sensor into zero', () => {
    const { status } = stationSliceFromSensors([])
    expect(status.temperature).toBeNull()
    expect(status.rainDaily).toBeNull()
    expect(status.lastFetchedAt).toBe(0)
  })
})

describe('the station carries every outdoor reading the standalone sensors used to', () => {
  const live = [
    ['8E:0x02', 'temperature', 20, '°C', 'Outdoor Temperature'],
    ['8E:0x07', 'humidity', 60, '%', 'Outdoor Humidity'],
    ['8E:3', 'temperature', 18, '°C', 'Feels Like'],
    ['8E:5', 'vpd', 0.8, 'kPa', 'VPD'],
    ['8E:0x03', 'temperature', 12, '°C', 'Dewpoint Temperature'],
    ['8E:0x0B', 'wind_speed', 2, 'm/s', 'Wind Speed'],
    ['8E:0x0C', 'wind_speed', 5, 'm/s', 'Wind Gust'],
    ['8E:0x19', 'wind_speed', 9, 'm/s', 'Max Daily Gust'],
    ['8E:0x15', 'irradiance', 300, 'W/m²', 'Solar Radiation'],
    ['8E:0x17', 'uv', 3, 'UV Index', 'UV Index'],
    ['8E:0x0A', 'wind_direction', 90, '°', 'Wind Direction'],
    ['8E:0x6D', 'wind_direction', 100, '°', 'Wind Direction Avg'],
    ['8E:0x0D', 'precipitation', 1, 'mm', 'Rain Event'],
    ['8E:0x0E', 'precipitation_rate', 2, 'mm/h', 'Rain Rate'],
    ['8E:0x7C', 'precipitation', 3, 'mm', '24-Hour Rain'],
    ['8E:0x10', 'precipitation', 4, 'mm', 'Daily Rain'],
    ['8E:0x11', 'precipitation', 5, 'mm', 'Weekly Rain'],
    ['8E:0x12', 'precipitation', 6, 'mm', 'Monthly Rain'],
    ['8E:0x13', 'precipitation', 7, 'mm', 'Yearly Rain'],
  ] as const

  const status = stationSliceFromSensors(
    live.map(([id, quantity, value, unit, name]) => sensor({ id, quantity, value, unit, name })),
  ).status

  it('fills the new fields', () => {
    expect(status.feelsLike).toBe(18)
    expect(status.vpd).toBeCloseTo(0.8, 5)
    expect(status.windGustMax).toBe(9)
    expect(status.windBearingAvg).toBe(100)
    expect(status.rain24h).toBe(3)
    expect(status.rainWeekly).toBe(5)
    expect(status.rainMonthly).toBe(6)
    expect(status.rainYearly).toBe(7)
  })

  it('keeps the existing fields on the right reading', () => {
    expect(status.temperature).toBe(20)
    expect(status.windGust).toBe(5)
    expect(status.rainDaily).toBe(4)
    expect(status.rainEvent).toBe(1)
    expect(status.windBearing).toBe(90)
    expect(status.dewPoint).toBe(12)
  })

  it('every one of them is a station reading, a battery is not', () => {
    for (const [id] of live) expect(isStationReadingSensorId(id)).toBe(true)
    expect(isStationReadingSensorId('8E:wh68batt')).toBe(false)
    expect(isStationReadingSensorId('gateway:tempinf')).toBe(false)
  })
})

describe('the station borrows the gateway barometer', () => {
  const outdoor = [sensor({ id: '8E:0x02', quantity: 'temperature', value: 20, unit: '°C' })]
  const gateway = [
    sensor({
      id: 'gateway:baromabsin',
      quantity: 'pressure',
      value: 990,
      unit: 'hPa',
    }),
    sensor({
      id: 'gateway:baromrelin',
      quantity: 'pressure',
      value: 1013,
      unit: 'hPa',
    }),
    sensor({
      id: 'gateway:tempinf',
      quantity: 'temperature',
      value: 25,
      unit: '°C',
    }),
  ]

  it('fills pressure from the relative barometer and never touches indoor temperature', () => {
    const { status } = stationSliceWithBorrowed(outdoor, gateway)
    expect(status.pressure).toBe(1013)
    expect(status.temperature).toBe(20)
  })

  it('falls back to the absolute barometer', () => {
    const { status } = stationSliceWithBorrowed(outdoor, gateway.slice(0, 1))
    expect(status.pressure).toBe(990)
  })

  it('a relative barometer with no value falls through to the absolute one', () => {
    const noRelative = [
      sensor({ id: 'gateway:baromrelin', quantity: 'pressure', value: null, unit: 'hPa' }),
      gateway[0],
    ].filter((s) => s !== undefined)
    expect(stationSliceWithBorrowed(outdoor, noRelative).status.pressure).toBe(990)
  })

  it('a station relative barometer with no value falls through to its absolute one', () => {
    const own = [
      sensor({ id: '8E:0x09', quantity: 'pressure', value: null, unit: 'hPa' }),
      sensor({ id: '8E:0x08', quantity: 'pressure', value: 980, unit: 'hPa' }),
    ]
    expect(stationSliceFromSensors(own).status.pressure).toBe(980)
  })

  it('a borrowed gateway sample does not move the station clock', () => {
    const stamped = gateway.map((g) => ({ ...g, lastUpdated: 9_999 }))
    const own = [{ ...outdoor[0]!, lastUpdated: 100 }]
    expect(stationSliceWithBorrowed(own, stamped).status.lastFetchedAt).toBe(100)
  })

  it('the station own barometer wins', () => {
    const own = [
      ...outdoor,
      sensor({ id: '8E:0x09', quantity: 'pressure', value: 1000, unit: 'hPa' }),
    ]
    expect(stationSliceWithBorrowed(own, gateway).status.pressure).toBe(1000)
  })

  it('stays null without any barometer', () => {
    expect(stationSliceWithBorrowed(outdoor, []).status.pressure).toBeNull()
  })
})

describe('the readings that had no place on the station', () => {
  const read = (id: string, quantity: string, value: number, unit: string, name?: string) =>
    stationSliceFromSensors([sensor({ id, quantity, value, unit, ...(name ? { name } : {}) })])
      .status

  it.each([
    ['8E:0x04', 'temperature', 'Wind Chill', 'windChill'],
    ['8E:0x05', 'temperature', 'Heat Index', 'heatIndex'],
    ['8E:0xA1', 'temperature', 'Black Globe Temperature', 'blackGlobe'],
    ['8E:0xA2', 'temperature', 'WBGT', 'wbgt'],
  ] as const)('%s fills its own field and never the temperature', (id, quantity, name, field) => {
    const status = read(id, quantity, 50, '°F', name)
    expect(status[field]).toBeCloseTo(10, 5)
    expect(status.temperature).toBeNull()
  })

  it.each([
    ['8E:0x14', 'rainTotal'],
    ['8E:totalrainin', 'rainTotal'],
    ['8E:hourlyrainin', 'rainHourly'],
    ['8E:hrain_piezo', 'rainHourly'],
  ] as const)('%s fills %s', (id, field) => {
    expect(read(id, 'precipitation', 3, 'mm')[field]).toBe(3)
  })

  it('a UV radiation is not the solar radiation', () => {
    const status = read('8E:0x16', 'irradiance', 40, 'µW/m²', 'UV Radiation')
    expect(status.solarRadiation).toBeNull()
    expect(status.illuminance).toBeNull()
    expect(isStationReadingSensorId('8E:0x16')).toBe(false)
  })

  it('what the station does not report is null, never 0', () => {
    const { status } = stationSliceFromSensors([
      sensor({ id: '8E:0x02', quantity: 'temperature', value: 20, unit: '°C' }),
    ])
    for (const field of [
      'illuminance',
      'windChill',
      'heatIndex',
      'blackGlobe',
      'wbgt',
      'rainHourly',
      'rainTotal',
    ] as const)
      expect(status[field], field).toBeNull()
  })
})

describe('the solar sensor and the unit the gateway is set to', () => {
  const solar = (value: number | null, unit: string) =>
    stationSliceFromSensors([sensor({ id: '8E:0x15', quantity: 'irradiance', value, unit })])

  it('in W/m2 it gives the radiation, and the light level the child used to show', () => {
    const { status } = solar(300, 'W/m2')
    expect(status.solarRadiation).toBe(300)
    expect(status.illuminance).toBeCloseTo(300 * 126.7, 5)
  })

  it.each([
    [38, 'Klux', 38_000],
    [500, 'lux', 500],
    [2, 'Kfc', 21_527.8],
  ])('%d %s is a light level, not a refused radiation', (value, unit, lux) => {
    const { status, refused } = solar(value, unit)
    expect(status.illuminance).toBeCloseTo(lux, 3)
    expect(status.solarRadiation).toBeNull()
    expect(refused).toEqual([])
  })

  it('a night of 0 is a reading, a missing value is not', () => {
    expect(solar(0, 'W/m²').status.illuminance).toBe(0)
    expect(solar(null, 'W/m²').status.illuminance).toBeNull()
  })

  it('supplies its sensor in either unit, and not without a value', () => {
    expect(stationSupplies(solar(300, 'W/m²').status, '8E:0x15')).toBe(true)
    expect(stationSupplies(solar(38, 'Klux').status, '8E:0x15')).toBe(true)
    expect(stationSupplies(solar(null, 'W/m²').status, '8E:0x15')).toBe(false)
    expect(stationSupplies(stationSliceFromSensors([]).status, '8E:0x15')).toBe(false)
  })
})

describe('the black globe thermometer', () => {
  it('is shown by the station and stays hardware of its own', () => {
    const own = [sensor({ id: '8E:0x02', quantity: 'temperature', value: 20, unit: '°C' })]
    const globe = [
      sensor({ id: 'B2:0xA1', quantity: 'temperature', value: 41, unit: '°C' }),
      sensor({ id: 'B2:0xA2', quantity: 'temperature', value: 27, unit: '°C' }),
    ]
    const { status } = stationSliceWithBorrowed(own, globe)
    expect(status.blackGlobe).toBe(41)
    expect(status.wbgt).toBe(27)
    expect(status.temperature).toBe(20)
  })
})

describe('the main hardware of a station made of several pieces', () => {
  const id = (key: string, quantity: string) => ({ id: key, quantity, unit: '' })

  it('is the one that gives the outdoor temperature', () => {
    expect(mainStationSensorId([id('W5:0x0B', 'wind_speed'), id('T8:0x02', 'temperature')])).toBe(
      'T8:0x02',
    )
  })

  it('without a thermometer it is the next outdoor reading', () => {
    expect(
      mainStationSensorId([id('W5:0x0E', 'precipitation_rate'), id('W6:0x0B', 'wind_speed')]),
    ).toBe('W6:0x0B')
  })

  it('is unknown when nothing outdoor is reported', () => {
    expect(mainStationSensorId([])).toBeNull()
  })
})
