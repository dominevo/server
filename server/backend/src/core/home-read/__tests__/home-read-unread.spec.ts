/**
 * What `home-read` says when part of the home did not answer (planning#1665): never that all is
 * well, always how many and which, and never an old figure as the one of now.
 *
 * Disarm checks, one for each function: the offline or silent device left out of `unread`; the
 * sentence for "nothing" used although something was not read; a last figure given without its age.
 */
import {
  DeviceFeature,
  DeviceRole,
  DeviceType,
  type HomeAnswer,
  HomeAnswerSchema,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { createHomeReadProvider } from '../home-read.provider.js'
import type { HomeDevice, HomeReads, HomeStatuses } from '../ports.js'
import { at, device, forecastOf, HOME_PLACE, madeUpHome, NOW } from './made-up-home.js'

/** One made-up home: its devices, what each has, and what each says (`null` = it did not answer). */
function homeOf(
  parts: readonly { device: HomeDevice; statuses: Readonly<Record<string, unknown>> }[],
  over: Partial<HomeReads> = {},
) {
  const statuses: HomeStatuses = Object.fromEntries(
    parts.map((part) => [String(part.device.id), part.statuses]),
  )
  const home = madeUpHome({
    devices: async () => parts.map((part) => part.device),
    devicesWith: async (caps) =>
      parts
        .filter((part) => caps.some((cap) => cap in part.statuses))
        .map((part) => part.device.id),
    statuses: async (ids) =>
      Object.fromEntries(ids.map((id) => [String(id), statuses[String(id)] ?? {}])),
    ...over,
  })
  return createHomeReadProvider(home, () => NOW)
}

const offline = { online: false, lastSeenAt: at(9, 10) }
const FRONT_DOOR = device(1, 'Porta ingresso', DeviceType.Lock, 'a-living', offline)
const BACK_DOOR = device(2, 'Porta retro', DeviceType.Lock, 'a-kitchen')
const locked = { 'lock-control': { state: 'locked', lastChangedAt: 1 } }
const LIGHT_ON = {
  device: device(3, 'Luce tavolo', DeviceType.Light, 'a-kitchen'),
  statuses: { switch: { on: true, lastChangedAt: 1 } },
}
const items = (answer: HomeAnswer) =>
  answer.unread?.items.map(({ name, reason, since }) => [name, reason, since]) ?? []
const values = (answer: HomeAnswer) =>
  answer.block?.type === 'values'
    ? Object.fromEntries(answer.block.values.map((one) => [one.label, one.value]))
    : null

describe('home_active', () => {
  it('names the lock that is offline, with since when, and does not say all is closed', async () => {
    const answer = await homeOf([
      { device: FRONT_DOOR, statuses: locked },
      { device: BACK_DOOR, statuses: locked },
    ]).active({})
    expect(HomeAnswerSchema.parse(answer)).toEqual(answer)
    expect(answer.about).toMatchObject({ count: 0, atLeast: true })
    expect(items(answer)).toEqual([['Porta ingresso', 'offline', '09:10']])
    expect(answer.hint).toContain('Of what could be read')
  })

  it('names the one that did not answer beside what is on', async () => {
    const answer = await homeOf([
      LIGHT_ON,
      { device: BACK_DOOR, statuses: { 'lock-control': null } },
    ]).active({})
    expect(answer.about).toMatchObject({ count: 1, atLeast: true })
    expect(items(answer)).toEqual([['Porta retro', 'no_answer', null]])
  })

  it('does not let a closed contact speak for a lock that did not answer', async () => {
    const contact = { entryOpen: false, lastChangedAt: 1 }
    const said = (lock: unknown) =>
      homeOf([{ device: BACK_DOOR, statuses: { contact, 'lock-control': lock } }]).active({})
    expect(items(await said(null))).toEqual([['Porta retro', 'no_answer', null]])
    const unlocked = await said({ state: 'unlocked', lastChangedAt: 1 })
    expect(unlocked.block).toMatchObject({ rows: [{ state: 'unlocked' }] })
  })

  it('names a window whose contact is silent, whatever else the sensor reports', async () => {
    const temperature = { temperature: 20, lastFetchedAt: 1, lastChangedAt: 1 }
    const answer = await homeOf([
      {
        device: device(4, 'Finestra', DeviceType.Sensor, null),
        statuses: { contact: null, 'temperature-sensor': temperature },
      },
    ]).active({})
    expect(items(answer)).toEqual([['Finestra', 'no_answer', null]])
  })

  it('says nothing about cameras and sensors: they are never on or open', async () => {
    const answer = await homeOf([
      { device: device(5, 'Camera', DeviceType.Camera, null, offline), statuses: { motion: null } },
      { device: device(6, 'Termometro', DeviceType.Sensor, null, offline), statuses: {} },
    ]).active({})
    expect(answer).toMatchObject({ unread: null, about: { atLeast: false } })
  })

  it('counts one that is unlocking, and tells where a cover stopped', async () => {
    const cover = (id: number, name: string, position: number | null) => ({
      device: device(id, name, DeviceType.Cover, null),
      statuses: { cover: { state: 'stopped', position, lastChangedAt: 1 } },
    })
    const answer = await homeOf([
      {
        device: BACK_DOOR,
        statuses: { 'lock-control': { state: 'unlocking', lastChangedAt: 1 } },
      },
      cover(10, 'Chiusa', 0),
      cover(11, 'Aperta', 100),
      cover(12, 'A metà', 50),
      cover(13, 'Chissà', null),
    ]).active({})
    expect(
      answer.block?.type === 'devices' && answer.block.rows.map((row) => [row.name, row.state]),
    ).toEqual([
      ['Porta retro', 'unlocking'],
      ['Aperta', 'open'],
      ['A metà', 'part_open'],
    ])
    expect(items(answer)).toEqual([['Chissà', 'not_reported', null]])
  })
})

describe('home_devices', () => {
  it('counts and names what it cannot say the state of, with the day when it was not today', async () => {
    const answer = await homeOf([
      {
        device: { ...FRONT_DOOR, lastSeenAt: at(21, 5, 25) },
        statuses: locked,
      },
      { device: BACK_DOOR, statuses: { 'lock-control': null } },
    ]).devices({ kind: 'lock' })
    expect(answer.about.count).toBe(2)
    expect(answer.unread?.count).toBe(2)
    expect(items(answer)).toEqual([
      ['Porta ingresso', 'offline', '2026-12-25 21:05'],
      ['Porta retro', 'no_answer', null],
    ])
  })
})

describe('home_batteries', () => {
  const battery = (level: number | null) => ({
    battery: { level, charging: 'unknown', sleeping: false, lastUpdated: 1 },
  })
  it('does not take a level nobody knows for a good one', async () => {
    const answer = await homeOf([
      { device: device(1, 'Finestra', DeviceType.Sensor, null), statuses: battery(null) },
      { device: device(2, 'Sirena', DeviceType.Siren, null), statuses: { battery: null } },
      { device: device(3, 'Cancello', DeviceType.Cover, null, offline), statuses: battery(80) },
      { device: device(4, 'Buona', DeviceType.Sensor, null), statuses: battery(90) },
    ]).batteries({})
    expect(answer.about).toMatchObject({ count: 0, atLeast: true })
    expect(items(answer)).toEqual([
      ['Finestra', 'not_reported', null],
      ['Sirena', 'no_answer', null],
      ['Cancello', 'offline', '09:10'],
    ])
    expect(answer.hint).toContain('Of what could be read')
  })

  it('says all is well only when every one said so', async () => {
    const answer = await homeOf([
      { device: device(4, 'Buona', DeviceType.Sensor, null), statuses: battery(90) },
    ]).batteries({})
    expect(answer).toMatchObject({ unread: null, about: { count: 0, atLeast: false } })
    expect(answer.hint).toMatch(/^No battery is low/)
  })
})

/** Its node is away: what it was declared as is kept, what it can do is gone from the hub. */
const away = (one: HomeDevice, over: Partial<HomeDevice> = {}) => ({
  device: { ...one, hasFunctionCap: undefined, ...over },
  statuses: {},
})

describe('a device whose node is away', () => {
  const HEALTHY = {
    device: device(20, 'Porta cantina', DeviceType.Lock, null),
    statuses: { ...locked, battery: { level: 90, charging: 'none', lastUpdated: 1 } },
  }
  const sensor = (id: number, name: string, role: DeviceRole | null) =>
    device(id, name, DeviceType.Sensor, 'a-kitchen', { role })
  const WINDOW = sensor(21, 'Finestra', DeviceRole.ContactSensor)

  it('is still a window: nothing is said to be closed, offline or not yet seen as such', async () => {
    for (const [over, reason, since] of [
      [offline, 'offline', '09:10'],
      [{ online: true }, 'no_answer', null],
    ] as const) {
      const home = homeOf([HEALTHY, away(WINDOW, over)])
      const open = await home.active({})
      expect(open.about).toMatchObject({ count: 0, atLeast: true })
      expect(items(open)).toEqual([['Finestra', reason, since]])
      expect(open.hint).toContain('Of what could be read')
      const windows = await home.devices({ kind: 'door_or_window' })
      expect(windows.about.count).toBe(1)
      expect(items(windows)).toEqual([['Finestra', reason, since]])
    }
  })

  it('that may be a window is named, one that says what else it senses is not', async () => {
    const home = homeOf([
      HEALTHY,
      away(sensor(22, 'Sensore', null), offline),
      away(sensor(23, 'Binario', DeviceRole.BinarySensor), offline),
      away(sensor(24, 'Termometro', DeviceRole.TemperatureSensor), offline),
    ])
    const names = ['Sensore', 'Binario']
    expect(items(await home.active({})).map(([name]) => name)).toEqual(names)
    const windows = await home.devices({ kind: 'door_or_window' })
    expect(windows.about).toMatchObject({ count: 0, atLeast: true })
    expect(items(windows).map(([name]) => name)).toEqual(names)
  })

  it('is a lock that is not known also when only its own capability is gone', async () => {
    const answer = await homeOf([
      { device: BACK_DOOR, statuses: {} },
      { device: WINDOW, statuses: { temperature: null } },
    ]).active({})
    expect(items(answer).map(([name]) => name)).toEqual(['Porta retro', 'Finestra'])
  })

  it('may have a battery: the ones declared with one first, never "none"', async () => {
    const declared = device(26, 'Sirena', DeviceType.Siren, null, {
      features: [DeviceFeature.BatteryOperated],
    })
    const answer = await homeOf([
      away(device(25, 'Luce', DeviceType.Light, null)),
      away(declared, offline),
      away(device(27, 'Gruppo', DeviceType.Container, null)),
    ]).batteries({})
    expect(answer.about).toMatchObject({ count: 0, atLeast: true })
    expect(items(answer)).toEqual([
      ['Sirena', 'offline', '09:10'],
      ['Luce', 'no_answer', null],
    ])
    expect(answer.hint).toContain('Of what could be read')
    const lost = await homeOf([HEALTHY, { device: declared, statuses: {} }]).batteries({})
    expect(items(lost)).toEqual([['Sirena', 'no_answer', null]])
  })

  it('is a weather station or an energy system that did not answer, not one that is missing', async () => {
    for (const type of [DeviceType.Weather, DeviceType.WeatherStation]) {
      const answer = await homeOf([away(device(28, 'Meteo', type, null), offline)], {
        forecast: async () => ({ state: 'home-not-set' }),
      }).weather({})
      expect(items(answer)).toEqual([['Meteo', 'offline', '09:10']])
      expect(answer.hint).not.toContain('set up')
    }
    const energy = await homeOf([
      away(device(29, 'Solare', DeviceType.EnergySystem, null), offline),
    ]).energy({})
    expect(items(energy)).toEqual([['Solare', 'offline', '09:10']])
    expect(energy.hint).toContain('could not be read')
  })

  it('is told from a healthy one also for a person whose rows do not say what a device can do', async () => {
    const bare = (part: { device: HomeDevice; statuses: Readonly<Record<string, unknown>> }) => {
      const { role: _role, features: _features, hasFunctionCap: _has, ...row } = part.device
      return { ...part, device: row }
    }
    const probe = { 'device-status': { online: true } }
    const well = bare({ ...HEALTHY, statuses: { ...HEALTHY.statuses, ...probe } })
    const thermometer = bare({
      device: device(24, 'Termometro', DeviceType.Sensor, null),
      statuses: probe,
    })
    const healthy = homeOf([well, thermometer])
    for (const answer of [await healthy.active({}), await healthy.batteries({})]) {
      expect(answer).toMatchObject({ unread: null, about: { count: 0, atLeast: false } })
    }
    const gone = homeOf([well, { ...bare(away(WINDOW)), statuses: {} }])
    for (const answer of [await gone.active({}), await gone.batteries({})]) {
      expect(items(answer)).toEqual([['Finestra', 'no_answer', null]])
    }
  })

  it('is not made up: a healthy home answers cleanly, and says what it does not have', async () => {
    const home = homeOf([HEALTHY], { forecast: async () => ({ state: 'home-not-set' }) })
    for (const answer of [await home.active({}), await home.batteries({})]) {
      expect(answer).toMatchObject({ unread: null, about: { count: 0, atLeast: false } })
    }
    expect((await home.energy({})).hint).toContain('No energy system is set up')
    expect((await home.weather({})).unread).toBeNull()
  })
})

describe('a device that has no state to read', () => {
  const STATELESS = [
    DeviceType.PetFeeder,
    DeviceType.WaterHeater,
    DeviceType.HeatPump,
    DeviceType.Dishwasher,
  ].map((type, index) => ({ device: device(30 + index, type, type, null), statuses: {} }))

  it('is left out of what is on, so the rest gets a clean answer', async () => {
    const closed = { device: BACK_DOOR, statuses: locked }
    const none = await homeOf([...STATELESS, closed]).active({})
    expect(none).toMatchObject({ unread: null, about: { count: 0, atLeast: false } })
    expect(none.hint).toMatch(/^Nothing is on/)
    const some = await homeOf([...STATELESS, LIGHT_ON]).active({})
    expect(some).toMatchObject({ unread: null, about: { count: 1, atLeast: false } })
  })

  it('is not said to be off when it is all that was asked about', async () => {
    const answer = await homeOf(STATELESS).active({})
    expect(answer).toMatchObject({ unread: null, about: { count: 0 } })
    expect(answer.hint).toContain('does not say whether')
  })

  it('is listed without a state, and as offline when it is', async () => {
    const [feeder, heater] = STATELESS
    if (feeder === undefined || heater === undefined) throw new Error('two are made above')
    const answer = await homeOf([
      feeder,
      { ...heater, device: { ...heater.device, ...offline } },
    ]).devices({})
    expect(answer.block).toMatchObject({ rows: [{ state: null }, { state: 'offline' }] })
    expect(items(answer)).toEqual([[heater.device.name, 'offline', '09:10']])
  })
})

describe('the question which devices have a capability', () => {
  it('names at most 16 at a time, as many as the hub takes, and still asks for all', async () => {
    const asked: (readonly string[])[] = []
    const kinds = [DeviceType.Light, DeviceType.Sensor, DeviceType.Lock, DeviceType.Weather]
    await homeOf(
      kinds.map((type, index) => ({ device: device(40 + index, type, type, null), statuses: {} })),
      {
        devicesWith: async (caps) => {
          asked.push(caps)
          return []
        },
      },
    ).devices({})
    expect(Math.max(...asked.map((caps) => caps.length))).toBeLessThanOrEqual(16)
    expect(new Set(asked.flat()).size).toBeGreaterThan(16)
  })
})

describe('home_events', () => {
  const cameras = [
    { device: device(9, 'Camera garage', DeviceType.Camera, null, offline), statuses: {} },
    { device: device(10, 'Camera giardino', DeviceType.Camera, null), statuses: {} },
    { device: device(11, 'Camera viale', DeviceType.Camera, null), statuses: {} },
  ]
  it('names the camera that is offline and the one whose events could not be read', async () => {
    const answer = await homeOf(cameras, {
      sightings: async () => ({ items: [], unreadCameraIds: [11], leftOut: 0, mayBeMore: false }),
    }).events({})
    expect(answer.about).toMatchObject({ count: 0, atLeast: true })
    expect(items(answer)).toEqual([
      ['Camera garage', 'offline', '09:10'],
      ['Camera viale', 'no_answer', null],
    ])
    expect(answer.hint).toContain('The cameras that could be read')
  })
})

describe('home_weather', () => {
  const report = (over: Readonly<Record<string, unknown>> = {}) => ({
    weather: {
      condition: 'cloudy',
      temperature: 7.3,
      humidity: 81,
      pressure: null,
      windSpeed: 5,
      windBearing: null,
      lastFetchedAt: NOW,
      ...over,
    },
  })
  const station = (over: Partial<HomeDevice> = {}) =>
    device(13, 'Meteo casa', DeviceType.Weather, null, over)
  const noForecast: Partial<HomeReads> = { forecast: async () => ({ state: 'home-not-set' }) }

  it('does not give what an offline station last said as the weather now', async () => {
    const answer = await homeOf([{ device: station(offline), statuses: report() }]).weather({})
    expect(values(answer)).not.toHaveProperty('temperature')
    expect(values(answer)).toHaveProperty('temperature_max')
    expect(items(answer)).toEqual([['Meteo casa', 'offline', '09:10']])
  })

  it('takes the source that is online', async () => {
    const answer = await homeOf([
      { device: station(offline), statuses: report({ temperature: -20 }) },
      { device: device(14, 'Tetto', DeviceType.Weather, null), statuses: report() },
    ]).weather({})
    expect(values(answer)).toMatchObject({ temperature: 7.3 })
  })

  it('says a source did not answer, not that there is none', async () => {
    const answer = await homeOf(
      [{ device: station(), statuses: { weather: null } }],
      noForecast,
    ).weather({})
    expect(answer.hint).not.toContain('No weather source')
    expect(items(answer)).toEqual([['Meteo casa', 'no_answer', null]])
  })

  it('gives an old figure with its age', async () => {
    const old = [{ device: station(), statuses: report({ lastFetchedAt: at(10, 30) }) }]
    const answer = await homeOf(old, noForecast).weather({})
    expect(values(answer)).toMatchObject({ temperature: 7.3 })
    expect(items(answer)).toEqual([['Meteo casa', 'old', '10:30']])
    expect(answer.hint).toContain('not of now')
  })

  it('prefers the weather now of the forecast to an old figure of the home', async () => {
    const ready = forecastOf(HOME_PLACE)
    if (ready.state !== 'ready') throw new Error('made up')
    const current = {
      condition: 'clear' as const,
      isDay: null,
      temperature: 12,
      dewPoint: null,
      cloudCover: null,
      uvIndex: null,
      visibility: null,
      windGust: null,
      humidity: null,
      pressure: null,
      windSpeed: null,
      windBearing: null,
      apparentTemperature: null,
      atMs: NOW,
    }
    const old = [{ device: station(), statuses: report({ lastFetchedAt: at(10, 30) }) }]
    const answer = await homeOf(old, {
      forecast: async () => ({ ...ready, forecast: { ...ready.forecast, current } }),
    }).weather({})
    expect(values(answer)).toMatchObject({ temperature: 12, condition: 'clear' })
  })
})

describe('home_energy', () => {
  const system = (over: Readonly<Record<string, unknown>> = {}) => ({
    'energy-system': {
      solar: { powerW: null, energyKwh: null, todayKwh: 4.2 },
      grid: null,
      house: null,
      heatPump: null,
      storage: null,
      lastFetchedAt: NOW,
      ...over,
    },
  })
  const solar = (over: Partial<HomeDevice> = {}) =>
    device(14, 'Impianto', DeviceType.EnergySystem, null, over)

  it('gives no figure of an offline system, and does not say there is none', async () => {
    const answer = await homeOf([{ device: solar(offline), statuses: system() }]).energy({})
    expect(answer.block).toBeNull()
    expect(items(answer)).toEqual([['Impianto', 'offline', '09:10']])
    expect(answer.hint).not.toContain('No energy system')
  })

  it('says a system did not answer', async () => {
    const answer = await homeOf([{ device: solar(), statuses: { 'energy-system': null } }]).energy(
      {},
    )
    expect(items(answer)).toEqual([['Impianto', 'no_answer', null]])
    expect(answer.hint).not.toContain('No energy system')
  })

  it('names the figures a part of the system does not report', async () => {
    const answer = await homeOf([{ device: solar(), statuses: system() }]).energy({})
    expect(values(answer)).toEqual({ solar_today: 4.2 })
    expect(answer.hint).toBe('Not reported: solar_now.')
  })

  it('gives an old figure with its age, and takes a system that is fresh before it', async () => {
    const old = { device: solar(), statuses: system({ lastFetchedAt: at(8) }) }
    const alone = await homeOf([old]).energy({})
    expect(items(alone)).toEqual([['Impianto', 'old', '08:00']])
    const second = {
      device: device(15, 'Secondo', DeviceType.EnergySystem, null),
      statuses: system({ solar: { powerW: 1, energyKwh: null, todayKwh: 1 } }),
    }
    expect((await homeOf([old, second]).energy({})).about.place).toBe('Secondo')
  })
})

describe('home_calendar', () => {
  it('names the calendar that could not be read, and a source without a name', async () => {
    const answer = await homeOf([], {
      calendar: async () => ({
        events: [],
        unread: [
          { name: 'Lavoro', reason: 'sign-in-required' },
          { name: null, reason: 'unreachable' },
        ],
      }),
    }).calendar({})
    expect(answer.about).toMatchObject({ count: 0, atLeast: true })
    expect(items(answer)).toEqual([
      ['Lavoro', 'no_answer', null],
      [null, 'no_answer', null],
    ])
    expect(answer.hint).toContain('that could be read')
  })
})
