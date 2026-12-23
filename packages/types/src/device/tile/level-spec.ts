/**
 * What a device shows at each LEVEL (S / M / L / Row, planning#1417), per kind and role: the
 * headline, the ordered groups of readings, the primary control, the extras. This is the DATA of the
 * design; `projectDeviceDesign` turns it, with the device's tile and detail, into a `WidgetDesign`.
 *
 * `DEVICE_LEVELS` is exhaustive over `TILE_ROLE_STATES`: a kind or a role that has no entry does not
 * compile, so a new device kind cannot ship without saying what its levels show.
 *
 * A reading is a `(cap, path)` pair of `HISTORY_CATALOG`; the projector emits it only when the
 * device wires that field, and a group with no wired reading is omitted (never a placeholder).
 */
import type { LevelGroupId, LevelReadingLabelId } from './level-words.js'
import type { TileKind, TileRolesOf, TileSecondaryType } from './tile-vocabulary.js'

export interface LevelReading {
  readonly cap: string
  readonly path: string
  readonly label: LevelReadingLabelId
}
const r = (cap: string, path: string, label: LevelReadingLabelId): LevelReading => ({
  cap,
  path,
  label,
})

/** Every reading a level can draw; the ids are what a spec names. */
export const LEVEL_READINGS = {
  temperature: r('temperature-sensor', 'temperature', 'temperature'),
  humidity: r('humidity-sensor', 'humidity', 'humidity'),
  power: r('power-meter', 'power', 'power'),
  energy: r('power-meter', 'energy', 'energy'),
  voltage: r('power-meter', 'voltage', 'voltage'),
  current: r('power-meter', 'current', 'current'),
  battery: r('battery', 'level', 'battery'),
  illuminance: r('ambient-light-sensor', 'illuminance', 'illuminance'),
  co2: r('air-quality-sensor', 'co2', 'co2'),
  voc: r('air-quality-sensor', 'voc', 'voc'),
  pm25: r('air-quality-sensor', 'pm25', 'pm25'),
  pm10: r('air-quality-sensor', 'pm10', 'pm10'),
  aqi: r('air-quality-sensor', 'aqi', 'aqi'),
  signal: r('network-link', 'signal', 'signal'),
  climateTemp: r('climate-control', 'currentTemp', 'temperature'),
  climateHumidity: r('climate-control', 'currentHumidity', 'humidity'),
  climateTarget: r('climate-control', 'target', 'target'),
  stationTemp: r('weather-station', 'temperature', 'temperature'),
  stationHumidity: r('weather-station', 'humidity', 'humidity'),
  pressure: r('weather-station', 'pressure', 'pressure'),
  windSpeed: r('weather-station', 'windSpeed', 'wind'),
  windGust: r('weather-station', 'windGust', 'gust'),
  rainRate: r('weather-station', 'rainRate', 'rainRate'),
  rainDaily: r('weather-station', 'rainDaily', 'rainDay'),
  uv: r('weather-station', 'uv', 'uv'),
  solarRadiation: r('weather-station', 'solarRadiation', 'solar'),
  humidifierHumidity: r('humidifier', 'currentHumidity', 'humidity'),
  waterHeaterTemp: r('water-heater', 'currentTemp', 'temperature'),
  waterHeaterTarget: r('water-heater', 'targetTemp', 'target'),
  vacuumBattery: r('vacuum-control', 'batteryLevel', 'charge'),
  mowerBattery: r('lawn-mower-control', 'batteryLevel', 'charge'),
  waterLevel: r('pet-fountain', 'waterLevel', 'waterLevel'),
  waterVolume: r('pet-fountain', 'waterVolume', 'waterVolume'),
  foodLevel: r('pet-feeder', 'foodLevel', 'foodLevel'),
  range: r('vehicle', 'range', 'range'),
  solarPower: r('energy-system', 'solar.powerW', 'solarPower'),
  gridPower: r('energy-system', 'grid.powerW', 'gridPower'),
  housePower: r('energy-system', 'house.powerW', 'housePower'),
  storageCharge: r('energy-system', 'storage.stateOfChargePct', 'storageCharge'),
  storagePower: r('energy-system', 'storage.powerW', 'storagePower'),
  cpu: r('workload', 'resources.cpuPercent', 'cpu'),
  memory: r('workload', 'resources.memoryPercent', 'memory'),
  workloadTemp: r('workload', 'resources.temperature', 'workloadTemp'),
} as const satisfies Readonly<Record<string, LevelReading>>
export type LevelReadingId = keyof typeof LEVEL_READINGS

export interface LevelGroup {
  readonly id: LevelGroupId
  readonly readings: readonly LevelReadingId[]
}
const g = (id: LevelGroupId, ...readings: LevelReadingId[]): LevelGroup => ({ id, readings })

/** What a primary control is: the tile's own, a cover's open / stop / close, or none. */
export type LevelPrimary = 'tile' | 'cover' | 'none'
/** An extra control: one secondary of the tile, or the detail rows' own controls. */
export type LevelExtra = TileSecondaryType | 'rows' | 'oscillation'

export interface LevelSpec {
  /** `value` draws the tile's value as the headline, `state` draws its state words. */
  readonly headline: 'value' | 'state'
  /** The reading that IS the headline: M / S never repeat it among the groups. */
  readonly headlineReading?: LevelReadingId
  /** In order of importance: the first is the last to be dropped. */
  readonly groups: readonly LevelGroup[]
  readonly primary: LevelPrimary
  readonly extras: readonly LevelExtra[]
  /** A composite: its children are drawn as a list in `l`. */
  readonly parts?: true
}

const BATTERY = g('battery', 'battery')
const SIGNAL = g('signal', 'signal')
const POWER = g('power', 'power', 'energy')
const ELECTRICAL = g('electrical', 'voltage', 'current')

const state = (
  groups: readonly LevelGroup[],
  primary: LevelPrimary,
  extras: readonly LevelExtra[] = [],
): LevelSpec => ({ headline: 'state', groups, primary, extras })

const measure = (
  headlineReading: LevelReadingId,
  groups: readonly LevelGroup[] = [BATTERY, SIGNAL],
): LevelSpec => ({ headline: 'value', headlineReading, groups, primary: 'none', extras: [] })

const SENSOR_BINARY = state([BATTERY, SIGNAL], 'none')
const COVER = state([BATTERY], 'cover', ['position'])
const CYCLE = state([POWER], 'tile')
const ACTION = state([], 'tile')
const PLAIN = state([], 'none')

type LevelTable = { [K in TileKind]: { [R in TileRolesOf<K>]: LevelSpec } }

export const DEVICE_LEVELS: LevelTable = {
  light: { light: state([POWER, SIGNAL], 'tile', ['level']) },
  switch: { plug: state([POWER, ELECTRICAL], 'tile') },
  fan: { fan: state([POWER], 'tile', ['speed', 'oscillation']) },
  heater: { heater: state([POWER], 'tile', ['setpoint']) },
  siren: { siren: state([BATTERY], 'tile') },
  lock: { lock: state([BATTERY, SIGNAL], 'tile') },
  cover: {
    shutter: COVER,
    blind: COVER,
    curtain: COVER,
    awning: COVER,
    window: COVER,
    garage: COVER,
    gate: COVER,
    door: COVER,
  },
  valve: { valve: state([BATTERY], 'tile', ['position']) },
  climate: {
    climate: {
      headline: 'value',
      headlineReading: 'climateTemp',
      groups: [g('comfort', 'climateHumidity', 'climateTarget')],
      primary: 'tile',
      extras: ['setpoint', 'modes'],
    },
  },
  alarm: { alarm: state([BATTERY], 'tile', ['modes']) },
  action: { button: ACTION, scene: ACTION, script: ACTION },
  vacuum: { vacuum: state([g('charge', 'vacuumBattery')], 'tile') },
  mower: { mower: state([g('charge', 'mowerBattery')], 'tile') },
  media: { media: state([], 'tile', ['level']) },
  'sensor-binary': {
    leak: SENSOR_BINARY,
    smoke: SENSOR_BINARY,
    contact: SENSOR_BINARY,
    motion: SENSOR_BINARY,
    tamper: SENSOR_BINARY,
    vibration: SENSOR_BINARY,
    connectivity: SENSOR_BINARY,
    sound: SENSOR_BINARY,
    binary: SENSOR_BINARY,
  },
  'sensor-measurement': {
    temperature: measure('temperature', [g('humidity', 'humidity'), BATTERY, SIGNAL]),
    ambient: measure('temperature', [g('humidity', 'humidity'), BATTERY, SIGNAL]),
    humidity: measure('humidity'),
    pressure: state([BATTERY, SIGNAL], 'none'),
    illuminance: measure('illuminance'),
    wind: state([BATTERY, SIGNAL], 'none'),
    rain: state([BATTERY, SIGNAL], 'none'),
    uv: state([BATTERY, SIGNAL], 'none'),
    'solar-radiation': state([BATTERY, SIGNAL], 'none'),
    'soil-moisture': state([BATTERY, SIGNAL], 'none'),
    power: measure('power', [g('energy', 'energy'), ELECTRICAL]),
    energy: measure('energy', [POWER, ELECTRICAL]),
    voltage: measure('voltage', [POWER]),
    current: measure('current', [POWER]),
    battery: measure('battery', [SIGNAL]),
    numeric: state([BATTERY, SIGNAL], 'none'),
    enum: state([BATTERY, SIGNAL], 'none'),
    timestamp: state([BATTERY, SIGNAL], 'none'),
    'air-quality': measure('aqi', [
      g('air', 'co2', 'voc'),
      g('particles', 'pm25', 'pm10'),
      BATTERY,
      SIGNAL,
    ]),
  },
  camera: { camera: PLAIN },
  humidifier: {
    humidifier: state([g('humidity', 'humidifierHumidity')], 'tile', ['modes']),
  },
  'water-heater': {
    'water-heater': {
      headline: 'value',
      headlineReading: 'waterHeaterTemp',
      groups: [g('temperature', 'waterHeaterTarget')],
      primary: 'tile',
      extras: ['setpoint'],
    },
  },
  appliance: { washer: CYCLE, dryer: CYCLE, dishwasher: CYCLE },
  'pet-feeder': { feeder: state([g('food', 'foodLevel'), BATTERY], 'tile') },
  'pet-fountain': { fountain: state([g('water', 'waterLevel', 'waterVolume')], 'tile') },
  vehicle: { vehicle: state([g('charge', 'range')], 'none') },
  energy: {
    system: {
      ...state(
        [
          g('solar', 'solarPower'),
          g('grid', 'gridPower'),
          g('home', 'housePower'),
          g('storage', 'storageCharge', 'storagePower'),
        ],
        'none',
      ),
      parts: true,
    },
  },
  weather: {
    station: {
      headline: 'value',
      headlineReading: 'stationTemp',
      groups: [
        g('wind', 'windSpeed', 'windGust'),
        g('rain', 'rainRate', 'rainDaily'),
        g('pressure', 'pressure'),
        g('comfort', 'stationHumidity'),
        g('sun', 'uv', 'solarRadiation'),
      ],
      primary: 'none',
      extras: [],
    },
    forecast: PLAIN,
  },
  presence: { person: state([BATTERY], 'none'), phone: state([BATTERY], 'none') },
  group: { group: { ...state([], 'tile', ['level']), parts: true } },
  'heat-pump': { 'heat-pump': { ...state([], 'tile', ['setpoint']), parts: true } },
  gateway: { gateway: { ...state([SIGNAL], 'none'), parts: true } },
  workload: {
    workload: state(
      [g('cpu', 'cpu'), g('memory', 'memory'), g('temperature', 'workloadTemp')],
      'tile',
    ),
  },
  update: { update: ACTION },
  notifier: { notifier: PLAIN },
  'event-emitter': { 'event-emitter': PLAIN },
  image: { image: PLAIN },
  control: {
    number: state([], 'none', ['rows']),
    select: state([], 'none', ['rows']),
    text: state([], 'none', ['rows']),
    'date-time': state([], 'none', ['rows']),
  },
  generic: { generic: ACTION },
}

/** The spec of a (kind, role), or `null` for a role the table does not know (a stored tile of an older vocabulary). */
export function levelSpecOf(kind: TileKind, role: string): LevelSpec | null {
  const roles: Readonly<Record<string, LevelSpec>> = DEVICE_LEVELS[kind]
  return roles[role] ?? null
}

/** The headline readings that are the device's OWN measured temperature while it heats or cools. */
const THERMAL_HEADLINE_READINGS: readonly LevelReadingId[] = ['climateTemp', 'waterHeaterTemp']

/**
 * Whether a kind LEADS with the temperature it measures while it heats or cools (a thermostat, a
 * water heater): the only kinds that carry `thermal` (planning#1524). Decided by the level spec,
 * never by a binding: a heat pump and a vehicle bind `climate-control` too and lead with their state.
 */
export function leadsWithOwnTemperature(kind: TileKind, role: string): boolean {
  const spec = levelSpecOf(kind, role)
  return (
    spec !== null &&
    spec.headline === 'value' &&
    spec.headlineReading !== undefined &&
    THERMAL_HEADLINE_READINGS.includes(spec.headlineReading)
  )
}
