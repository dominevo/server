/**
 * A made-up home behind the ports of `home-read`: every room, device and figure is invented. The
 * specs and the function benchmark (`scripts/eval/assistant-tools`) ask the same one.
 */
import type {
  CalendarEvent,
  WeatherDay,
  WeatherForecastAnswer,
  WeatherPlace,
} from '@dominevo/types'
import { DeviceRole, DeviceType } from '@dominevo/types'
import type {
  HomeDevice,
  HomePictureRead,
  HomeReads,
  HomeSighting,
  HomeStatuses,
} from '../ports.js'

/** Sunday 27 December 2026, 14:30 where the process runs. */
export const NOW = new Date(2026, 11, 27, 14, 30).getTime()
export const at = (hour: number, minute = 0, day = 27): number =>
  new Date(2026, 11, day, hour, minute).getTime()

export function device(
  id: number,
  name: string,
  type: DeviceType,
  areaId: string | null,
  over: Partial<HomeDevice> = {},
): HomeDevice {
  return {
    id,
    name,
    type,
    areaId,
    location: null,
    online: true,
    disabled: false,
    isCamera: type === DeviceType.Camera,
    parentDeviceId: null,
    addonId: 'made-up',
    role: null,
    features: [],
    hasFunctionCap: true,
    ...over,
  }
}

const AREAS = [
  { id: 'a-kitchen', name: 'Cucina' },
  { id: 'a-living', name: 'Soggiorno' },
  { id: 'a-garden', name: 'Giardino' },
  { id: 'a-garage', name: 'Garage' },
]

const DEVICES: readonly HomeDevice[] = [
  device(1, 'Luce tavolo', DeviceType.Light, 'a-kitchen'),
  device(2, 'Luce piano', DeviceType.Light, 'a-kitchen'),
  device(3, 'Finestra cucina', DeviceType.Sensor, 'a-kitchen'),
  device(4, 'Lampada divano', DeviceType.Light, 'a-living'),
  device(5, 'Termostato', DeviceType.Climate, 'a-living'),
  device(6, 'Porta ingresso', DeviceType.Lock, 'a-living'),
  device(7, 'Tapparella soggiorno', DeviceType.Cover, 'a-living'),
  device(8, 'Portone garage', DeviceType.Cover, 'a-garage', { role: DeviceRole.CoverGarage }),
  device(9, 'Camera garage', DeviceType.Camera, 'a-garage'),
  device(10, 'Camera giardino', DeviceType.Camera, 'a-garden'),
  device(11, 'Robot', DeviceType.Vacuum, 'a-living'),
  device(12, 'Termometro giardino', DeviceType.Sensor, 'a-garden'),
  device(13, 'Meteo casa', DeviceType.Weather, null),
  device(14, 'Impianto solare', DeviceType.EnergySystem, null),
  device(15, 'Lavatrice', DeviceType.Washer, 'a-garage'),
  device(16, 'Luce vecchia', DeviceType.Light, 'a-kitchen', { disabled: true }),
  device(17, 'Faro camera garage', DeviceType.Light, null, { parentDeviceId: 9 }),
]

const consumable = (key: string, label: string, over: Readonly<Record<string, unknown>>) => ({
  key,
  label,
  level: null,
  status: null,
  lastResetAt: null,
  resettable: false,
  ...over,
})

const STATUSES: HomeStatuses = {
  1: { switch: { on: true, lastChangedAt: 1 }, brightness: { level: 60, lastChangedAt: 1 } },
  2: { switch: { on: false, lastChangedAt: 1 } },
  3: {
    contact: { entryOpen: true, lastChangedAt: 1 },
    battery: { level: 8, charging: 'none', sleeping: false, lastUpdated: 1 },
  },
  4: { switch: { on: true, lastChangedAt: 1 } },
  5: {
    'climate-control': {
      mode: 'heat',
      currentTemp: 20.46,
      target: 21,
      minTemp: 7,
      maxTemp: 30,
      tempStep: 0.5,
      lastChangedAt: 1,
    },
  },
  6: {
    'lock-control': { state: 'locked', lastChangedAt: 1 },
    battery: { level: 80, charging: 'none', sleeping: false, lastUpdated: 1 },
  },
  7: { cover: { state: 'stopped', position: 40, lastChangedAt: 1 } },
  8: { cover: { state: 'open', position: 100, lastChangedAt: 1 } },
  11: {
    'vacuum-control': { state: 'docked' },
    consumables: {
      lastChangedAt: 1,
      items: [
        consumable('brush', 'Spazzola', { level: 9 }),
        consumable('bin', 'Sacchetto', { status: 'full', kind: 'waste' }),
        consumable('filter', 'Filtro', { level: 70, status: 'ok' }),
        consumable('dust', 'Contenitore', { level: 5, kind: 'waste' }),
      ],
    },
  },
  12: { 'temperature-sensor': { temperature: 6.2, lastFetchedAt: 1, lastChangedAt: 1 } },
  13: {
    weather: {
      condition: 'cloudy',
      temperature: 7.34,
      humidity: 81,
      pressure: null,
      windSpeed: 5,
      windBearing: null,
      lastFetchedAt: NOW,
    },
  },
  14: {
    'energy-system': {
      solar: { powerW: 850, energyKwh: 9000, todayKwh: 4.21 },
      grid: {
        powerW: null,
        importKwh: null,
        exportKwh: null,
        importTodayKwh: 6.02,
        exportTodayKwh: null,
      },
      house: { powerW: 420, energyKwh: null, todayKwh: 9.8 },
      heatPump: null,
      storage: null,
      lastFetchedAt: NOW,
    },
  },
}

const SIGHTINGS: readonly HomeSighting[] = [
  { deviceId: 9, className: 'person', firstSeen: at(8, 5) },
  { deviceId: 10, className: 'animal', firstSeen: at(11, 40) },
  { deviceId: 9, className: 'vehicle', firstSeen: at(12, 15) },
  { deviceId: 10, className: 'person', firstSeen: at(13, 2) },
]

const utc = (day: number): number => Date.UTC(2026, 11, day)
const CALENDAR: readonly CalendarEvent[] = [
  { id: 'e1', calendarId: 'c', title: 'Dentista', startMs: at(17, 30), endMs: at(18, 0) },
  {
    id: 'e2',
    calendarId: 'c',
    title: 'Raccolta carta',
    startMs: utc(28),
    endMs: utc(29),
    allDay: true,
  },
  {
    id: 'e3',
    calendarId: 'c',
    title: 'Cena da Anna',
    startMs: at(20, 0, 29),
    endMs: at(23, 0, 29),
  },
  { id: 'e4', calendarId: 'c', title: 'Ieri', startMs: utc(26), endMs: utc(27), allDay: true },
]

const place = (id: string, name: string | null, timeZone: string | null): WeatherPlace => ({
  id,
  kind: name === null ? 'home' : 'saved',
  owner: name === null ? 'house' : 'mine',
  name,
  region: null,
  country: null,
  timeZone,
  hasPosition: true,
})
/** Lago is where the process runs; Isole is so far east that its day is already the 28th. */
export const HOME_PLACE = place('home', null, null)
export const PLACES: readonly WeatherPlace[] = [
  HOME_PLACE,
  place('w-lago', 'Lago', null),
  place('w-isole', 'Isole', 'Pacific/Kiritimati'),
]

const forecastDay = (date: string, over: Partial<WeatherDay> = {}): WeatherDay => ({
  date,
  condition: 'cloudy',
  temperatureMax: 9.6,
  temperatureMin: 2.4,
  precipitation: 0,
  precipitationProbability: 10,
  snowfall: null,
  windSpeedMax: 4,
  windGustMax: null,
  windBearing: null,
  uvIndexMax: null,
  sunriseMs: null,
  sunsetMs: null,
  ...over,
})

export const CREDIT = {
  text: 'Weather data by a made-up service',
  shortText: 'Made-up weather',
  url: 'https://weather.example/',
} as const

export function forecastOf(
  asked: WeatherPlace,
  over: Partial<Extract<WeatherForecastAnswer, { state: 'ready' }>> = {},
): WeatherForecastAnswer {
  return {
    state: 'ready',
    place: asked,
    source: { id: 'a:b', name: 'Made-up', credit: CREDIT },
    fetchedAtMs: NOW,
    ageMs: 0,
    refreshFailure: null,
    waitsForTurnUntilMs: null,
    expired: false,
    forecast: {
      current: null,
      hourly: null,
      daily: [
        forecastDay('2026-12-27'),
        forecastDay('2026-12-28', {
          condition: 'rain',
          temperatureMax: 10,
          temperatureMin: 5,
          precipitation: 6.4,
          precipitationProbability: 60,
          windSpeedMax: 5,
        }),
        forecastDay('2026-12-29', { condition: 'clear', temperatureMax: 31 }),
      ],
      alerts: null,
    },
    nextPrecipitation: { state: 'unknown' },
    ...over,
  }
}

/** What the hub says of a camera that has just been looked at. */
export const pictureOf = (over: Partial<HomePictureRead> = {}): HomePictureRead => ({
  capturedAt: NOW,
  ageMs: 0,
  state: null,
  battery: false,
  ...over,
})

export interface MadeUpHome extends HomeReads {
  readonly asked: { read: string; input: unknown }[]
}

/** `over` replaces a read: a person who sees less, a read that fails, a name with something in it. */
export function madeUpHome(over: Partial<HomeReads> = {}): MadeUpHome {
  const asked: { read: string; input: unknown }[] = []
  const reads: HomeReads = {
    devices: async () => DEVICES,
    areas: async () => AREAS,
    devicesWith: async (caps) =>
      Object.entries(STATUSES)
        .filter(([, statuses]) => caps.some((cap) => cap in statuses))
        .map(([id]) => Number(id)),
    statuses: async (ids) =>
      Object.fromEntries(ids.map((id) => [String(id), STATUSES[String(id)] ?? {}])),
    sightings: async ({ cameraIds, what }) => ({
      items: SIGHTINGS.filter(
        (item) => cameraIds.includes(item.deviceId) && (what === null || item.className === what),
      ),
      unreadCameraIds: [],
      leftOut: 0,
      mayBeMore: false,
    }),
    picture: async () => pictureOf(),
    weatherPlaces: async () => PLACES,
    forecast: async (placeId) => {
      const found = PLACES.find((one) => one.id === (placeId ?? 'home'))
      return found === undefined
        ? { state: 'unavailable', reason: 'place-not-found', refreshFailure: null }
        : forecastOf(found)
    },
    // Whoever asks here holds nothing to switch with, unless a spec says so.
    switchable: async () => new Set<number>(),
    calendar: async () => ({ events: CALENDAR, unread: [] }),
    ...over,
  }
  return {
    asked,
    devices: () => reads.devices(),
    areas: () => reads.areas(),
    devicesWith: (caps) => reads.devicesWith(caps),
    statuses: (deviceIds, caps) => {
      asked.push({ read: 'statuses', input: { deviceIds, caps } })
      return reads.statuses(deviceIds, caps)
    },
    sightings: (input) => {
      asked.push({ read: 'sightings', input })
      return reads.sightings(input)
    },
    switchable: (deviceIds) => reads.switchable(deviceIds),
    picture: (cameraId) => {
      asked.push({ read: 'picture', input: cameraId })
      return reads.picture(cameraId)
    },
    weatherPlaces: () => reads.weatherPlaces(),
    forecast: (placeId) => {
      asked.push({ read: 'forecast', input: placeId })
      return reads.forecast(placeId)
    },
    calendar: (fromMs, toMs) => reads.calendar(fromMs, toMs),
  }
}
