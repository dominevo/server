/**
 * `home-read` (planning#1665): what each short question answers about a made-up home.
 *
 * Disarm checks: the rooms that exist dropped from an unknown room's hint; an offline device read
 * from its last status; a waste bin's low level counted as low; the day's start dropped from the
 * events; a figure nobody reports answered as 0; the day of a place read where the hub is; the
 * thermometer of the home given to another place.
 */
import {
  DeviceRole,
  DeviceType,
  HOME_READ_MAX_ROWS,
  type HomeAnswer,
  HomeAnswerSchema,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { createHomeReadProvider } from '../home-read.provider.js'
import type { HomeReads } from '../ports.js'
import { at, device, forecastOf, HOME_PLACE, madeUpHome, NOW } from './made-up-home.js'

function ask(over: Partial<HomeReads> = {}) {
  const home = madeUpHome(over)
  return { home, provider: createHomeReadProvider(home, () => NOW) }
}

const names = (answer: HomeAnswer): readonly string[] =>
  answer.block?.type === 'devices' ? answer.block.rows.map((row) => row.name) : []
const rows = (answer: HomeAnswer) => (answer.block?.type === 'table' ? answer.block.rows : [])
const values = (answer: HomeAnswer) =>
  answer.block?.type === 'values'
    ? Object.fromEntries(answer.block.values.map((v) => [v.label, [v.value, v.unit]]))
    : {}

describe('devices', () => {
  it('finds the lights of a room with their state and brightness, never a disabled one', async () => {
    const answer = await ask().provider.devices({ room: 'cucina', kind: 'light' })
    expect(HomeAnswerSchema.parse(answer)).toEqual(answer)
    expect(answer.about).toEqual({ place: 'Cucina', count: 2, atLeast: false })
    expect(answer.block).toEqual({
      type: 'devices',
      rows: [
        {
          deviceId: 1,
          name: 'Luce tavolo',
          room: 'Cucina',
          kind: 'light',
          state: 'on',
          reading: { value: 60, unit: '%' },
        },
        {
          deviceId: 2,
          name: 'Luce piano',
          room: 'Cucina',
          kind: 'light',
          state: 'off',
          reading: null,
        },
      ],
    })
  })

  it('marks what this person may switch where it stands, and answers when that is not known', async () => {
    const asked: number[][] = []
    const { provider } = ask({
      switchable: async (ids) => {
        asked.push([...ids])
        return new Set([2])
      },
    })
    const answer = await provider.devices({ room: 'cucina' })
    const rowsOfIt = answer.block?.type === 'devices' ? answer.block.rows : []
    expect(
      rowsOfIt.filter((row) => row.control === 'power').map(({ deviceId }) => deviceId),
    ).toEqual([2])
    // Asked of lamps and switches alone: a window has nothing to switch.
    expect(asked).toEqual([[1, 2]])
    const silent = ask({ switchable: () => Promise.reject(new Error('x')) }).provider
    expect(names(await silent.devices({ room: 'cucina', kind: 'light' }))).toHaveLength(2)
  })

  it('finds a name by its words, whatever their case and accents', async () => {
    expect(names(await ask().provider.devices({ name: 'GARAGE portone' }))).toEqual([
      'Portone garage',
    ])
  })

  it('tells a window sensor from a thermometer', async () => {
    const { provider } = ask()
    expect(names(await provider.devices({ kind: 'door_or_window' }))).toEqual(['Finestra cucina'])
    const sensors = await provider.devices({ kind: 'sensor' })
    expect(sensors.block).toMatchObject({
      rows: [{ name: 'Termometro giardino', state: null, reading: { value: 6.2, unit: '°C' } }],
    })
  })

  it('places an accessory where its camera is', async () => {
    const answer = await ask().provider.devices({ room: 'garage', kind: 'light' })
    expect(names(answer)).toEqual(['Faro camera garage'])
  })

  it('answers an unknown room with the rooms that exist, and shows nothing', async () => {
    const answer = await ask().provider.devices({ room: 'mansarda' })
    expect(answer.block).toBeNull()
    for (const room of ['Cucina', 'Soggiorno', 'Garage', 'Giardino']) {
      expect(answer.hint).toContain(room)
    }
  })

  it.each([
    { name: 'piscina' },
    { room: 'piscina' },
    { room: 'piscina', kind: 'appliance' as const },
    { room: 'giardino', kind: 'appliance' as const },
    { room: 'cucina', name: 'piscina' },
  ])('a miss names what there is, and leads to no page and no category: %j', async (question) => {
    const { provider } = ask()
    const known = (await provider.devices({})).block
    if (known?.type !== 'devices') throw new Error('no devices')
    const names = known.rows.flatMap(({ name, room }) => [name, room ?? name])
    for (const { block, hint } of [
      await provider.devices(question),
      ...('name' in question ? [] : [await provider.active(question)]),
    ]) {
      expect(block).toBeNull()
      expect(names.some((name) => hint?.includes(name))).toBe(true)
      expect(hint).toContain('Name no page, section or menu of the app')
      expect(hint).not.toContain('appliance')
    }
  })

  it('counts nothing where nothing was looked at', async () => {
    const { provider } = ask()
    expect((await provider.devices({ name: 'piscina' })).about.count).toBeNull()
    expect((await provider.active({ room: 'piscina' })).about.count).toBeNull()
    expect((await provider.devices({ room: 'giardino', kind: 'appliance' })).about.count).toBe(0)
  })

  it('names the thing that is called like a room nobody has', async () => {
    const { provider } = ask({
      devices: async () => [device(9, 'Piscina', DeviceType.Camera, 'a-garden')],
    })
    const { hint } = await provider.devices({ room: 'piscina' })
    expect(hint).toContain('What has that name: Piscina.')
  })

  it('a kind of cover is the declared one', async () => {
    const { provider } = ask({
      devices: async () => [
        device(1, 'Est', DeviceType.Cover, null, { role: DeviceRole.CoverShutter }),
        device(2, 'Ovest', DeviceType.Cover, null, { role: DeviceRole.CoverCurtain }),
        device(3, 'Nord', DeviceType.Cover, null, { role: DeviceRole.CoverGarage }),
      ],
    })
    expect(names(await provider.devices({ name: 'le tende' }))).toEqual(['Ovest'])
    expect(names(await provider.devices({ name: 'tapparelle' }))).toEqual(['Est'])
    expect(names(await provider.devices({ name: 'garage doors' }))).toEqual(['Nord'])
  })

  it('says an offline device is offline, not what it last reported', async () => {
    const answer = await ask({
      devices: async () => [device(1, 'Luce tavolo', DeviceType.Light, null, { online: false })],
    }).provider.devices({})
    expect(answer.block).toMatchObject({ rows: [{ state: 'offline', reading: null }] })
  })

  it('says how many rows it left out', async () => {
    const many = Array.from({ length: HOME_READ_MAX_ROWS + 5 }, (_, i) =>
      device(100 + i, `Luce ${i}`, DeviceType.Light, null),
    )
    const answer = await ask({ devices: async () => many }).provider.devices({})
    expect(names(answer)).toHaveLength(HOME_READ_MAX_ROWS)
    expect(answer).toMatchObject({ about: { count: HOME_READ_MAX_ROWS + 5 }, more: 5 })
  })

  it('fails when the devices cannot be read, instead of saying there are none', async () => {
    const { provider } = ask({ devices: async () => Promise.reject(new Error('down')) })
    await expect(provider.devices({})).rejects.toThrow()
  })
})

describe('active', () => {
  it('lists what is on, open or running, and no camera or sensor', async () => {
    expect(names(await ask().provider.active({}))).toEqual([
      'Luce tavolo',
      'Finestra cucina',
      'Lampada divano',
      'Termostato',
      'Tapparella soggiorno',
      'Portone garage',
    ])
  })

  it('says so when nothing is', async () => {
    const answer = await ask().provider.active({ room: 'giardino' })
    expect(answer).toMatchObject({ about: { place: 'Giardino', count: 0 }, block: null })
    expect(answer.hint).toContain('Nothing is on')
  })
})

describe('batteries', () => {
  it('lists the low battery and the parts to look after, not a waste bin that is nearly empty', async () => {
    expect(rows(await ask().provider.batteries({}))).toEqual([
      ['Finestra cucina', 'battery', '8 %'],
      ['Robot', 'Spazzola', '9 %'],
      ['Robot', 'Sacchetto', 'full'],
    ])
  })
})

describe('events', () => {
  it('lists what every camera saw today, the newest first', async () => {
    const answer = await ask().provider.events({})
    expect(rows(answer).map((row) => row[2])).toEqual(['person', 'vehicle', 'animal', 'person'])
    expect(rows(answer)[0]).toEqual(['13:02', 'Camera giardino', 'person'])
    expect(answer.about).toEqual({ place: null, count: 4, atLeast: false })
  })

  it('asks for the cameras named and the class wanted, from midnight', async () => {
    const { provider, home } = ask()
    const answer = await provider.events({ camera: 'garage', what: 'person' })
    expect(answer.about.place).toBe('Camera garage')
    expect(home.asked).toEqual([
      { read: 'sightings', input: { cameraIds: [9], what: 'person', minutes: 14 * 60 + 30 } },
    ])
  })

  it('leaves out what began before today', async () => {
    const answer = await ask({
      sightings: async () => ({
        unreadCameraIds: [],
        items: [
          { deviceId: 9, className: 'person', firstSeen: at(23, 59, 26) },
          { deviceId: 9, className: 'person', firstSeen: at(0, 1) },
        ],
        leftOut: 0,
        mayBeMore: false,
      }),
    }).provider.events({})
    expect(rows(answer)).toEqual([['00:01', 'Camera garage', 'person']])
  })

  it('says a count is a lower bound when more may be there', async () => {
    const answer = await ask({
      sightings: async () => ({
        unreadCameraIds: [],
        items: [{ deviceId: 9, className: 'person', firstSeen: at(9) }],
        leftOut: 7,
        mayBeMore: null,
      }),
    }).provider.events({})
    expect(answer).toMatchObject({ about: { count: 8, atLeast: true }, more: 7 })
  })

  it.each([
    '*',
    'tutte',
    'tutte le telecamere',
    'all cameras',
    'cameras',
    'ogni telecamera',
  ])('all the cameras are meant by %j', async (camera) => {
    const { provider, home } = ask()
    await provider.events({ camera })
    const [read] = home.asked.filter((one) => one.read === 'sightings')
    expect(read?.input).toMatchObject({ cameraIds: [9, 10] })
  })

  it.each([
    ['Casa', 'Uno', 'telecamera casa'],
    ['Casa', 'Uno', 'la telecamera di casa'],
    ['Tutti', 'Uno', 'telecamera tutti'],
    ['Esterno', 'Casa ingresso', 'casa'],
    ['Esterno', 'Casa ingresso', 'telecamera casa'],
    ['Esterno', 'House front', 'house'],
    ['Esterno', 'House front', 'house camera'],
  ])('a room %s or a camera %s that carries the word is meant by %j', async (room, name, camera) => {
    const { provider, home } = ask({
      areas: async () => [{ id: 'a-1', name: room }],
      devices: async () => [
        device(9, name, DeviceType.Camera, 'a-1'),
        device(10, 'Due', DeviceType.Camera, null),
      ],
    })
    await provider.events({ camera })
    const [read] = home.asked.filter((one) => one.read === 'sightings')
    expect(read?.input).toMatchObject({ cameraIds: [9] })
  })

  it.each([
    ['all', 'Alley'],
    ['tutte le telecamere', 'Vista tutti'],
  ])('%j is every camera with one called %s as well', async (camera, name) => {
    const { provider, home } = ask({
      devices: async () => [
        device(9, name, DeviceType.Camera, null),
        device(10, 'Due', DeviceType.Camera, null),
      ],
    })
    await provider.events({ camera })
    const [read] = home.asked.filter((one) => one.read === 'sightings')
    expect(read?.input).toMatchObject({
      cameraIds: expect.toSatisfy(
        (ids: number[]) => ids.toSorted((a, b) => a - b).join() === '9,10',
      ),
    })
  })

  it('fails when the events cannot be read, and names the cameras for an unknown one', async () => {
    const down = ask({
      sightings: async ({ cameraIds }) => ({
        items: [],
        unreadCameraIds: cameraIds,
        leftOut: 0,
        mayBeMore: null,
      }),
    })
    await expect(down.provider.events({})).rejects.toThrow()
    const answer = await ask().provider.events({ camera: 'tetto' })
    expect(answer).toMatchObject({ about: { count: null }, block: null })
    expect(answer.hint).toContain('No camera has that name or place. The cameras are: Camera ')
  })
})

describe('weather and energy', () => {
  it('answers the figures the home reports, in units a person says', async () => {
    const answer = await ask().provider.weather({})
    expect(answer.about.place).toBe('Meteo casa')
    expect(values(answer)).toEqual({
      condition: ['cloudy', null],
      temperature: [7.3, '°C'],
      temperature_min: [2.4, '°C'],
      temperature_max: [9.6, '°C'],
      rain_chance: [10, '%'],
      rain: [0, 'mm'],
      humidity: [81, '%'],
      wind: [18, 'km/h'],
    })
  })

  it('leaves out a figure nobody reports, never a zero', async () => {
    expect(values(await ask().provider.energy({}))).toEqual({
      house_today: [9.8, 'kWh'],
      house_now: [420, 'W'],
      solar_today: [4.2, 'kWh'],
      solar_now: [850, 'W'],
      grid_import_today: [6, 'kWh'],
    })
  })

  it('says a home without either has none', async () => {
    const { provider } = ask({ devices: async () => [] })
    expect((await provider.energy({})).hint).toContain('No energy system')
  })
})

describe('the forecast', () => {
  const TOMORROW = {
    condition: ['rain', null],
    temperature_min: [5, '°C'],
    temperature_max: [10, '°C'],
    rain_chance: [60, '%'],
    rain: [6.4, 'mm'],
    wind: [18, 'km/h'],
  }

  it('answers tomorrow without what is true only now, and names whose data it is', async () => {
    const answer = await ask().provider.weather({ day: 'tomorrow' })
    expect(values(answer)).toEqual(TOMORROW)
    expect(answer.hint).toContain('tomorrow')
    expect(answer.credit).toEqual({ shortText: 'Made-up weather', url: 'https://weather.example/' })
  })

  it('finds a saved place by its name, and never puts the thermometer of the home there', async () => {
    const { provider, home } = ask()
    const answer = await provider.weather({ place: 'lago' })
    expect(answer.about.place).toBe('Lago')
    expect(values(answer)).toMatchObject({
      temperature_max: [9.6, '°C'],
      condition: ['cloudy', null],
    })
    expect(values(answer)).not.toHaveProperty('temperature')
    expect(home.asked).toEqual([{ read: 'forecast', input: 'w-lago' }])
  })

  it('reads today and tomorrow where the place is, not where the hub is', async () => {
    const { provider } = ask()
    expect(values(await provider.weather({ place: 'Isole' }))).toMatchObject({
      rain_chance: [60, '%'],
    })
    expect(values(await provider.weather({ place: 'Isole', day: 'tomorrow' }))).toMatchObject({
      temperature_max: [31, '°C'],
    })
  })

  it('a place nobody saved is answered with the ones there are, and nothing is read', async () => {
    const { provider, home } = ask()
    const answer = await provider.weather({ place: 'Parigi' })
    expect(answer.block).toBeNull()
    expect(answer.hint).toMatch(/Lago.*Isole|Isole.*Lago/)
    // Often a room was meant, which is no place of the weather.
    expect(answer.hint).toContain('call home_devices with that room')
    expect(home.asked).toEqual([])
  })

  it('a forecast that cannot be read leaves the weather now, and says so', async () => {
    for (const forecast of [
      async () => Promise.reject(new Error('FORBIDDEN')),
      async () => ({ state: 'home-not-set' as const }),
    ]) {
      const { provider } = ask({ forecast })
      const now = await provider.weather({})
      expect(values(now)).toMatchObject({ temperature: [7.3, '°C'] })
      expect(values(now)).not.toHaveProperty('temperature_max')
      expect(now.hint).toContain('no forecast')
      expect(now.credit).toBeNull()
      const tomorrow = await provider.weather({ day: 'tomorrow' })
      expect(tomorrow.block).toBeNull()
      expect(tomorrow.hint).toContain('no forecast')
    }
  })

  it('a home without a weather source and without a forecast says so', async () => {
    const { provider } = ask({
      devices: async () => [],
      forecast: async () => ({ state: 'home-not-set' }),
    })
    expect((await provider.weather({})).hint).toContain('No weather source')
  })

  it('says how old an old forecast is', async () => {
    const { provider } = ask({
      forecast: async () => forecastOf(HOME_PLACE, { expired: true, ageMs: 7 * 3_600_000 }),
    })
    expect((await provider.weather({ day: 'tomorrow' })).hint).toContain('7 hours old')
  })
})

describe('calendar', () => {
  it('lists today only when nothing else is asked', async () => {
    expect(rows(await ask().provider.calendar({}))).toEqual([['2026-12-27', '17:30', 'Dentista']])
  })

  it('keeps an all-day event on its own date', async () => {
    expect(rows(await ask().provider.calendar({ days: 3 }))).toEqual([
      ['2026-12-27', '17:30', 'Dentista'],
      ['2026-12-28', null, 'Raccolta carta'],
      ['2026-12-29', '20:00', 'Cena da Anna'],
    ])
  })
})
