/** What the hub answers to the large readings, for the specs and the screenshots. Invented. */
import type {
  CapLinksRead,
  EnergySystemStatus,
  HeatPumpStatus,
  WeatherCondition,
  WeatherForecastAnswer,
  WeatherHour,
  WeatherPlace,
} from '@dominevo/types'

const HOUR_MS = 3_600_000

type Ready = Extract<WeatherForecastAnswer, { readonly state: 'ready' }>

export const PLACE_HOME: WeatherPlace = {
  id: 'home',
  kind: 'home',
  owner: 'house',
  name: null,
  region: null,
  country: null,
  timeZone: 'UTC',
  hasPosition: true,
}
const saved = (id: string, name: string, owner: WeatherPlace['owner']): WeatherPlace => ({
  ...PLACE_HOME,
  id,
  kind: 'saved',
  owner,
  name,
})
export const PLACE_HOUSE = saved('p-lake', 'Lake house', 'house')
export const PLACE_MINE = saved('p-own', 'Sea', 'mine')
export const PLACES = [PLACE_HOME, PLACE_HOUSE, PLACE_MINE]

const point = (condition: WeatherCondition, temperature: number | null) => ({
  condition,
  isDay: true,
  temperature,
  apparentTemperature: null,
  humidity: null,
  dewPoint: null,
  pressure: null,
  cloudCover: null,
  visibility: null,
  uvIndex: null,
  windSpeed: null,
  windGust: null,
  windBearing: null,
})

const SKY: readonly (readonly [WeatherCondition, number])[] = [
  ['partly-cloudy', 12],
  ['cloudy', 11],
  ['cloudy', 10],
  ['light-rain', 9],
  ['rain', 9],
  ['rain', 8],
  ['cloudy', 8],
  ['clear', 7],
  ['clear', 7],
  ['fog', 6],
]

/** Cloudy, with rain from the fourth hour on; the first hour is the one now running. */
export function forecastAt(now: number, place: WeatherPlace = PLACE_HOME): Ready {
  const start = Math.floor(now / HOUR_MS) * HOUR_MS
  const hourly: readonly WeatherHour[] = SKY.map(([condition, temperature], at) => ({
    startMs: start + at * HOUR_MS,
    ...point(condition, temperature),
    precipitation: null,
    precipitationProbability: null,
  }))
  return {
    state: 'ready',
    place,
    source: {
      id: 'demo:forecast',
      name: 'Demo forecast',
      credit: {
        text: 'Weather data by the demo forecast',
        shortText: 'Demo forecast',
        url: 'https://example.com/weather',
      },
    },
    fetchedAtMs: now,
    ageMs: 0,
    refreshFailure: null,
    waitsForTurnUntilMs: null,
    expired: false,
    forecast: {
      current: { atMs: now, ...point('cloudy', 12.3) },
      hourly: [...hourly],
      daily: null,
      alerts: null,
    },
    nextPrecipitation: {
      state: 'expected',
      kind: 'rain',
      startMs: start + 3 * HOUR_MS,
      endMs: start + 6 * HOUR_MS,
      probability: 80,
      amount: 2,
    },
  }
}

/** The sun gives, the rest of it goes to the grid and to the battery. */
export const ENERGY_STATUS: EnergySystemStatus = {
  solar: { powerW: 4200, energyKwh: null, todayKwh: 18.4 },
  grid: {
    powerW: -900,
    importKwh: null,
    exportKwh: null,
    importTodayKwh: 1.2,
    exportTodayKwh: 6,
  },
  house: { powerW: 1100, energyKwh: null, todayKwh: 9.5 },
  heatPump: null,
  storage: {
    stateOfChargePct: 78,
    storedKwh: 7.8,
    capacityKwh: 10,
    powerW: 2200,
    chargedKwh: null,
    dischargedKwh: null,
    chargedTodayKwh: 5,
    dischargedTodayKwh: 2,
    healthPct: null,
  },
  lastFetchedAt: 1,
}

type CapLink = Extract<CapLinksRead, { readonly status: 'ok' }>['links'][number]

/** The heat pump of the house is another device. */
export const HEAT_PUMP_LINK: CapLink = {
  linkId: 'heat-pump',
  cap: 'energy-system',
  slot: 'heatPump',
  mode: 'reference',
  source: { deviceId: 205, cap: 'heat-pump-status' },
  state: 'linked',
}

export const HEAT_PUMP_STATUS: HeatPumpStatus = {
  circuits: [],
  system: { silent: null, away: null, additionalHeater: null, holiday: null },
  power: { thermalW: 2400, electricalW: 640, compressorPct: null },
  temperatures: { supply: null, return: null, outdoor: null },
  energy: { thermalKwh: null, electricalKwh: null },
  waterPressureBar: null,
  starts: null,
  workingTime: null,
  heatDemand: null,
  heatSourceType: null,
  compressorRunning: null,
  hourAverage: null,
  lastFetchedAt: 1,
}
