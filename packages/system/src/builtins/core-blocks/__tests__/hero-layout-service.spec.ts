import { DeviceRole, DeviceType, SWITCH_DEFAULT_OPTIONS, userError } from '@dominevo/types'
import type { CapCaller, IScopedLogger } from '@dominevo/types'
import { frameworkCatalogLookup } from '@dominevo/types/node'
import type { HeroLookups } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { HeroLayoutService, type HeroLayoutReader } from '../hero-layout-service.js'

interface Logged {
  readonly message: string
  readonly tags: unknown
  readonly level?: 'debug' | 'warn'
}

const SESSION: CapCaller = { userId: 'alice', isAdmin: false }

function logger(into: Logged[]): IScopedLogger {
  const line =
    (level: 'debug' | 'warn') =>
    (message: string, ctx?: { tags?: unknown }): void => {
      into.push({ message, tags: ctx?.tags, level })
    }
  const self: IScopedLogger = {
    debug: line('debug'),
    info: line('warn'),
    warn: line('warn'),
    error: line('warn'),
    child: () => self,
    withTags: () => self,
  }
  return self
}

function service(
  reader: Partial<HeroLayoutReader>,
  logs: Logged[] = [],
  lookups: HeroLookups = frameworkCatalogLookup,
): HeroLayoutService {
  return new HeroLayoutService({
    logger: logger(logs),
    now: () => 1_700_000_000_000,
    lookups,
    reader: {
      device: async () => ({
        type: DeviceType.Switch,
        role: DeviceRole.SwitchHeater,
        name: 'Stove',
        online: true,
        features: [],
      }),
      caps: async () => [{ capName: 'switch' }],
      slice: async () => ({ on: true, lastChangedAt: 1 }),
      remoteCommands: async () => 0,
      switchOptions: async () => SWITCH_DEFAULT_OPTIONS,
      powerSupplySettable: async () => true,
      ...reader,
    },
  })
}

describe('hero-layout provider', () => {
  it('serves the fixed rows of a type and role (D1033)', async () => {
    const heater = await service({}).getLayout({
      deviceType: DeviceType.Switch,
      role: DeviceRole.SwitchHeater,
    })
    expect(heater.rows).toEqual(['run-for', 'cycle'])
    // D1097: every switch layout carries the run-for row; a device without a
    // timed-run binding is filtered out when the hero model is built.
    const plain = await service({}).getLayout({ deviceType: DeviceType.Switch })
    expect(plain.rows).toContain('run-for')
  })

  it('getDetail serves the device hero with its tile, and null for an unreadable device (tagged)', async () => {
    const detail = await service({}).getDetail({ caller: SESSION, deviceId: 7, locale: 'en' })
    expect(detail?.tile.authority).toBe(7)
    const logs: Logged[] = []
    const none = await service(
      { device: async () => Promise.reject(new Error('gone')) },
      logs,
    ).getDetail({ caller: SESSION, deviceId: 7, locale: 'en' })
    expect(none).toBeNull()
    expect(logs.some((l) => JSON.stringify(l.tags) === '{"deviceId":7}')).toBe(true)
  })

  it('getDetail hands the station readings it read to the detail (planning#1654)', async () => {
    const detail = await service({
      device: async () => ({
        type: DeviceType.WeatherStation,
        role: null,
        name: 'Station',
        online: true,
        features: [],
      }),
      caps: async () => [{ capName: 'weather-station' }],
      slice: async () => ({ temperature: 18.4, dewPoint: 10.5, lastFetchedAt: 1 }),
    }).getDetail({ caller: SESSION, deviceId: 7, locale: 'it' })
    expect(detail?.rows.map((r) => `${r.label?.text} ${r.status?.text}`)).toEqual([
      'Temperatura 18.4°C',
      'Punto di rugiada 10.5°C',
    ])
  })

  it('resolveControlCall refuses an id the model does not offer as stale, with no call', async () => {
    expect(
      await service({}).resolveControlCall({ deviceId: 7, controlId: 'ghost', locale: 'en' }),
    ).toEqual({ status: 'refused', reason: 'stale' })
  })

  it('a switch whose provider says it cannot be set offers no on/off', async () => {
    const model = await service({
      switchOptions: async () => ({ supportsSetState: false, supportsPowerCycle: true }),
    }).getHeroModel({ caller: SESSION, deviceId: 7 })
    expect(model?.ownPower).toBeNull()
  })

  it('a robot offers only the commands its bound provider implements (planning#1422)', async () => {
    const robot = (implementedMethods?: readonly string[]) =>
      service({
        device: async () => ({
          type: DeviceType.Vacuum,
          role: null,
          name: 'Robot',
          online: true,
          features: [],
        }),
        caps: async () => [{ capName: 'vacuum-control', implementedMethods }],
        slice: async () => ({
          state: 'cleaning',
          batteryLevel: null,
          fanSpeed: null,
          availableFanSpeeds: [],
          progress: null,
          errorCode: null,
          errorLabel: null,
          lastChangedAt: 1,
        }),
      }).getHeroModel({ caller: SESSION, deviceId: 7 })
    const offered = (model: Awaited<ReturnType<typeof robot>>) =>
      model?.rows
        .find((r) => r.id === 'vacuum')
        ?.controls.flatMap((c) => (c.kind === 'action' ? [c.action.call.method] : []))
    expect(offered(await robot(['start', 'stop']))).toEqual(['stop'])
    expect(offered(await robot())).toEqual(['pause', 'stop', 'returnToBase', 'locate'])
  })

  it('a switch whose options cannot be read is a plain on/off switch, and says so tagged', async () => {
    const logs: Logged[] = []
    const model = await service(
      {
        switchOptions: async () => Promise.reject(new Error('request timed out')),
      },
      logs,
    ).getHeroModel({ caller: SESSION, deviceId: 7 })
    expect(model?.ownPower).not.toBeNull()
    const line = logs.find((l) => l.message.includes('switch options'))
    expect(line?.tags).toEqual({ deviceId: 7 })
  })

  it('a camera whose linked supply only reports offers no power on / off (D1058)', async () => {
    const camera = {
      device: async () => ({
        type: DeviceType.Camera,
        role: null,
        name: 'Cam',
        online: true,
        features: [],
      }),
      caps: async () => [{ capName: 'power-source' }],
      slice: async () => ({ switchOn: true, offSeconds: 10, lastFetchedAt: 1 }),
    }
    const refused = await service({
      ...camera,
      powerSupplySettable: async () => false,
    }).getHeroModel({
      caller: SESSION,
      deviceId: 21,
    })
    expect(refused?.powerSupply?.powerOn).toBeNull()
    expect(refused?.powerSupply?.restart.call.method).toBe('forceRestart')

    const logs: Logged[] = []
    const unread = await service(
      {
        ...camera,
        powerSupplySettable: async () => Promise.reject(new Error('timed out')),
      },
      logs,
    ).getHeroModel({ caller: SESSION, deviceId: 21 })
    expect(unread?.powerSupply?.powerOn).not.toBeNull()
    expect(logs.find((l) => l.message.includes('power supply'))?.tags).toEqual({
      deviceId: 21,
    })
  })

  it('a numeric sensor reads with the unit of the quantity its device stored', async () => {
    const model = await service({
      device: async () => ({
        type: DeviceType.Sensor,
        role: DeviceRole.NumericSensor,
        name: 'Grid frequency',
        online: true,
        features: [],
        quantity: 'frequency',
      }),
      caps: async () => [{ capName: 'numeric-sensor' }],
      slice: async () => ({ value: 49.9, lastFetchedAt: 1 }),
    }).getHeroModel({ caller: SESSION, deviceId: 7 })
    expect(JSON.stringify(model)).toContain('"49.9 Hz"')
  })

  it('an unknown device answers null and says so on the record, tagged', async () => {
    const logs: Logged[] = []
    const model = await service({ device: async () => null }, logs).getHeroModel({
      caller: SESSION,
      deviceId: 9,
    })
    expect(model).toBeNull()
    expect(logs).toEqual([expect.objectContaining({ tags: { deviceId: 9 } })])
  })

  it('builds the model from the bound caps and their slices', async () => {
    const model = await service({}).getHeroModel({ caller: SESSION, deviceId: 7 })
    expect(model?.state).toBe('on')
    expect(model?.ownPower?.source).toBe('switch')
  })

  it('a slice that cannot be read is not answered: the heater is unknown, never off', async () => {
    const logs: Logged[] = []
    const model = await service(
      { slice: async () => Promise.reject(new Error('boom')) },
      logs,
    ).getHeroModel({
      caller: SESSION,
      deviceId: 7,
    })
    expect(model?.state).toBe('unknown')
    expect(model?.ownPower?.on).toBeNull()
    expect(logs.every((l) => (l.tags as { deviceId: number }).deviceId === 7)).toBe(true)
    expect(logs.length).toBeGreaterThan(0)
  })

  it('the remote is offered to any type when it holds commands', async () => {
    const model = await service({ remoteCommands: async () => 3 }).getHeroModel({
      caller: SESSION,
      deviceId: 7,
    })
    expect(model?.remote).toMatchObject({ commands: 3, open: { id: 'remote.open' } })
  })

  it('a remote that cannot be asked still shows its button, without a count', async () => {
    const model = await service({
      remoteCommands: async () => Promise.reject(new Error('x')),
    }).getHeroModel({
      caller: SESSION,
      deviceId: 7,
    })
    expect(model?.remote).toMatchObject({ commands: null, open: { id: 'remote.open' } })
  })

  it('a remote with no commands shows no button', async () => {
    const model = await service({ remoteCommands: async () => 0 }).getHeroModel({
      caller: SESSION,
      deviceId: 7,
    })
    expect(model?.remote).toBeNull()
  })

  it('a caller that may not act is told what to hide', async () => {
    const reader = { slice: vi.fn(async () => ({ on: true, lastChangedAt: 1 })) }
    const model = await service(reader).getHeroModel({
      caller: SESSION,
      deviceId: 7,
      canActuate: false,
    })
    expect(model?.gated).toContain('own-power')
    const open = await service(reader).getHeroModel({ caller: SESSION, deviceId: 7 })
    expect(open?.gated).toEqual([])
  })
})

describe('hero-layout getRowModels', () => {
  it('answers a whole list in order, null for an unknown id, and reads each device once', async () => {
    const device = vi.fn(async (id: number) =>
      id === 99
        ? null
        : {
            type: DeviceType.Switch,
            role: DeviceRole.SwitchHeater,
            name: `Dev ${id}`,
            online: true,
            features: [],
          },
    )
    const rows = await service({ device }).getRowModels({ deviceIds: [3, 99, 4] })
    expect(rows.map((r) => r?.deviceId ?? null)).toEqual([3, null, 4])
    expect(rows[0]).toMatchObject({ scene: { id: 'heater' }, name: 'Dev 3' })
    expect(rows[0]?.primary).toMatchObject({ kind: 'toggle', id: 'own-power' })
    expect(device).toHaveBeenCalledTimes(3)
  })

  it('a caller that may not act gets rows without an inline control', async () => {
    const [row] = await service({}).getRowModels({ deviceIds: [1], canActuate: false })
    expect(row?.primary).toBeNull()
  })

  it('keeps the order across chunks of 16 and reads a repeated id once', async () => {
    const device = vi.fn(async (id: number) => ({
      type: DeviceType.Switch,
      role: DeviceRole.SwitchHeater,
      name: `Dev ${id}`,
      online: true,
      features: [],
    }))
    const ids = [...Array.from({ length: 40 }, (_, i) => 100 + i), 105, 100]
    const rows = await service({ device }).getRowModels({ deviceIds: ids })
    expect(rows.map((r) => r?.deviceId)).toEqual(ids)
    expect(device).toHaveBeenCalledTimes(40)
  })

  it('a device that throws is a null row with a tagged warning, the others still answer', async () => {
    const logs: Logged[] = []
    const device = async (id: number) => {
      if (id === 2) throw new Error('registry down')
      return {
        type: DeviceType.Switch,
        role: DeviceRole.SwitchHeater,
        name: 'D',
        online: true,
        features: [],
      }
    }
    const rows = await service({ device }, logs).getRowModels({ deviceIds: [1, 2, 3] })
    expect(rows.map((r) => r?.deviceId ?? null)).toEqual([1, null, 3])
    expect(logs).toEqual([expect.objectContaining({ tags: { deviceId: 2 } })])
    const caps = await service(
      { caps: async () => Promise.reject(new Error('x')) },
      logs,
    ).getRowModels({
      deviceIds: [5],
    })
    expect(caps).toEqual([null])
  })

  it('an empty list is an empty answer', async () => {
    expect(await service({}).getRowModels({ deviceIds: [] })).toEqual([])
  })
})

describe('hero texts reach the wire through the injected catalog lookup', () => {
  const metered: Partial<HeroLayoutReader> = {
    caps: async () => [{ capName: 'switch' }, { capName: 'power-meter' }],
    slice: async (_d, c) =>
      c === 'switch'
        ? { on: true, lastChangedAt: 1 }
        : { power: 1500, energy: 2, lastFetchedAt: 1_700_000_000_000 },
  }

  it('carries {en, it}, Italian read from the catalog', async () => {
    const m = await service(metered).getHeroModel({ caller: SESSION, deviceId: 1 })
    expect(m?.sideTiles?.right[0]?.label).toEqual({ en: 'Power', it: 'Potenza' })
  })

  it('answers English in every language when the catalog has nothing', async () => {
    const empty: HeroLookups = () => () => undefined
    const m = await service(metered, [], empty).getHeroModel({ caller: SESSION, deviceId: 1 })
    expect(m?.sideTiles?.right[0]?.label).toEqual({ en: 'Power', it: 'Power' })
  })
})

describe('hero-layout tiles (planning#1282)', () => {
  const lockReader: Partial<HeroLayoutReader> = {
    device: async () => ({
      type: DeviceType.Lock,
      role: null,
      name: 'Front door',
      online: true,
      features: [],
    }),
    caps: async () => [{ capName: 'lock-control' }],
    slice: async () => ({ state: 'locked', lastChangedAt: 1_699_999_000_000 }),
  }
  const request = {
    deviceId: 7,
    ref: { kind: 'device', deviceId: 7 } as const,
    authority: 7,
  }

  it('a tile is the projected hero, rendered in the caller locale, stamped with the last change', async () => {
    const [tile] = await service(lockReader).getTiles({ items: [request], locale: 'it' })
    expect(tile).toMatchObject({
      kind: 'lock',
      state: 'locked',
      guarded: true,
      at: 1_699_999_000_000,
      primary: { id: 'unlock', confirm: 'unlock' },
    })
    expect(tile?.stateText.text).toBe('Chiusa')
    expect(tile?.stateText.key).toMatch(/^vocab:hero\./)
  })

  it('a child thermostat standing in for its container keeps the colour of its mode (planning#1639)', async () => {
    const CONTAINER = 60
    const CHILD = 61
    const child = (mode: string, action: string) =>
      service({
        device: async (id) => ({
          type: id === CONTAINER ? DeviceType.Container : DeviceType.Climate,
          role: null,
          name: id === CONTAINER ? 'Air conditioner' : 'Climate',
          online: true,
          features: [],
          tileChoice: id === CONTAINER ? { secondaryControls: [] } : null,
        }),
        caps: async () => [{ capName: 'climate-control' }],
        slice: async () => ({
          mode,
          action,
          availableModes: ['off', 'heat', 'cool', 'dry'],
          fanMode: '',
          availableFanModes: [],
          preset: '',
          availablePresets: [],
          target: 21,
          targetHigh: null,
          targetLow: null,
          targetHumidity: null,
          currentTemp: 20,
          currentHumidity: null,
          swingVertical: null,
          swingHorizontal: null,
          lastFetchedAt: 1,
        }),
      })
    const shade = async (mode: string, action: string) => {
      const [tile] = await child(mode, action).getTiles({
        items: [
          {
            deviceId: CHILD,
            ref: { kind: 'device', deviceId: CHILD },
            authority: CHILD,
            choiceFrom: CONTAINER,
          },
        ],
        locale: 'en',
      })
      const [row] = await child(mode, action).getRowModels({ deviceIds: [CHILD] })
      expect({ tone: row?.look.tone, lit: row?.lit }).toEqual({ tone: tile?.tone, lit: tile?.lit })
      return { tone: tile?.tone, lit: tile?.lit, choiceFrom: tile?.choiceFrom }
    }
    expect(await shade('heat', 'idle')).toEqual({ tone: 'heat', lit: false, choiceFrom: CONTAINER })
    expect(await shade('heat', 'heating')).toMatchObject({ tone: 'heat', lit: true })
    expect(await shade('dry', 'drying')).toMatchObject({ tone: 'info', lit: true })
  })

  it('a tile says talk only for a device bound to intercom — the binding the talk plane reads', async () => {
    const withIntercom: Partial<HeroLayoutReader> = {
      ...lockReader,
      caps: async () => [{ capName: 'lock-control' }, { capName: 'intercom' }],
    }
    const [bound] = await service(withIntercom).getTiles({ items: [request], locale: 'en' })
    const [plain] = await service(lockReader).getTiles({ items: [request], locale: 'en' })
    expect(bound?.talk).toBe(true)
    expect(plain?.talk).toBe(false)
  })

  it('a camera linked action is a ready scene tile under the camera, and nothing is read for it', async () => {
    let reads = 0
    const reader: Partial<HeroLayoutReader> = {
      device: async () => {
        reads += 1
        return null
      },
    }
    const [tile] = await service(reader).getTiles({
      items: [
        {
          deviceId: 10,
          ref: { kind: 'action', actionId: 'a-light' },
          authority: 10,
          action: { name: 'Lights', needsInput: false },
        },
      ],
      locale: 'en',
    })
    expect(tile).toMatchObject({
      ref: { kind: 'action', actionId: 'a-light' },
      authority: 10,
      kind: 'action',
      state: 'ready',
      name: 'Lights',
      guarded: false,
      primary: { id: 'run', needsInput: false },
    })
    expect(reads).toBe(0)
  })

  it('a linked action is stamped with its link record, not with the read', async () => {
    const items = [
      {
        deviceId: 10,
        ref: { kind: 'action' as const, actionId: 'a-light' },
        authority: 10,
        action: { name: 'Lights', needsInput: false, at: 4242 },
      },
    ]
    const [tile] = await service({}).getTiles({ items, locale: 'en' })
    expect(tile?.at).toBe(4242)
  })

  it('an action request without its name is no tile', async () => {
    const [tile] = await service({}).getTiles({
      items: [{ deviceId: 10, ref: { kind: 'action', actionId: 'a' }, authority: 10 }],
      locale: 'en',
    })
    expect(tile).toBeNull()
  })

  it('an unknown device and a failed read are both a null tile, the failure logged with the device', async () => {
    const logs: Logged[] = []
    const reader: Partial<HeroLayoutReader> = {
      device: async (id) => (id === 8 ? null : Promise.reject(new Error('down'))),
    }
    const tiles = await service(reader, logs).getTiles({
      items: [
        { ...request, deviceId: 8 },
        { ...request, deviceId: 9 },
      ],
      locale: 'en',
    })
    expect(tiles).toEqual([null, null])
    expect(logs.some((l) => JSON.stringify(l.tags) === '{"deviceId":9}')).toBe(true)
  })

  it('resolves the action the tile offers to the model own call, and refuses one it does not', async () => {
    const svc = service(lockReader)
    expect(
      await svc.resolveTileCall({ deviceId: 7, action: 'unlock', locale: 'en' }),
    ).toMatchObject({
      status: 'ok',
      call: { cap: 'lock-control', method: 'unlock' },
      confirm: 'unlock',
    })
    expect(await svc.resolveTileCall({ deviceId: 7, action: 'lock', locale: 'en' })).toEqual({
      status: 'refused',
      reason: 'stale',
    })
    expect(
      await svc.resolveTileCall({ deviceId: 7, action: 'setLevel', value: 3, locale: 'en' }),
    ).toEqual({ status: 'refused', reason: 'stale' })
  })

  it('a caller who may not actuate is refused, not handed the call', async () => {
    expect(
      await service(lockReader).resolveTileCall({
        deviceId: 7,
        canActuate: false,
        action: 'unlock',
        locale: 'en',
      }),
    ).toEqual({ status: 'refused', reason: 'stale' })
  })

  it('a jammed lock offers retry and both directions of its pair, the unlock still confirmed (planning#1540)', async () => {
    const svc = service({
      ...lockReader,
      slice: async () => ({ state: 'jammed', lastChangedAt: 1 }),
    })
    expect(
      await svc.resolveTileCall({ deviceId: 7, action: 'unlock', locale: 'en' }),
    ).toMatchObject({
      status: 'ok',
      call: { cap: 'lock-control', method: 'unlock' },
      confirm: 'unlock',
    })
    expect(await svc.resolveTileCall({ deviceId: 7, action: 'lock', locale: 'en' })).toMatchObject({
      status: 'ok',
      call: { cap: 'lock-control', method: 'lock' },
    })
    expect(await svc.resolveTileCall({ deviceId: 7, action: 'retry', locale: 'en' })).toMatchObject(
      {
        status: 'ok',
        call: { method: 'lock' },
      },
    )
  })
})

describe('the run path accepts what the tile offers while its state is unknown (planning#1465)', () => {
  const lockReader: Partial<HeroLayoutReader> = {
    device: async () => ({
      type: DeviceType.Lock,
      role: null,
      name: 'Front door',
      online: true,
      features: [],
    }),
    caps: async () => [{ capName: 'lock-control' }],
    slice: async () => ({ state: 'locked', lastChangedAt: 1_699_999_000_000 }),
  }
  const unknownLock: Partial<HeroLayoutReader> = {
    ...lockReader,
    slice: async () => ({ state: 'unknown', lastChangedAt: 1 }),
  }

  it('both directions of the pair resolve, with the unlock confirmation, and primary stays null', async () => {
    const svc = service(unknownLock)
    const detail = await svc.getDetail({ caller: SESSION, deviceId: 7, locale: 'en' })
    expect(detail?.tile.primary).toBeNull()
    expect(detail?.tile.pair?.map((a) => a.id)).toEqual(['lock', 'unlock'])
    expect(await svc.resolveTileCall({ deviceId: 7, action: 'lock', locale: 'en' })).toMatchObject({
      status: 'ok',
      call: { method: 'lock' },
    })
    expect(
      await svc.resolveTileCall({ deviceId: 7, action: 'unlock', locale: 'en' }),
    ).toMatchObject({ status: 'ok', call: { method: 'unlock' }, confirm: 'unlock' })
  })

  it('a caller who may not actuate gets neither direction', async () => {
    const svc = service(unknownLock)
    for (const action of ['lock', 'unlock'] as const) {
      expect(
        await svc.resolveTileCall({ deviceId: 7, canActuate: false, action, locale: 'en' }),
      ).toEqual({ status: 'refused', reason: 'stale' })
    }
  })

  it('a known state does not accept the direction the tile does not offer', async () => {
    expect(
      await service(lockReader).resolveTileCall({ deviceId: 7, action: 'lock', locale: 'en' }),
    ).toEqual({ status: 'refused', reason: 'stale' })
  })
})

describe('hero Where row: the bounded movement read (planning#1383)', () => {
  const MOVING = {
    state: 'moving' as const,
    fromStay: null,
    sinceMs: 1_700_000_000_000 - 12 * 60_000,
  }
  const personal: Partial<HeroLayoutReader> = {
    device: async () => ({
      type: DeviceType.PersonalDevice,
      role: DeviceRole.PersonalPhone,
      name: 'Phone',
      online: true,
      features: [],
    }),
    caps: async () => [{ capName: 'location' }],
    slice: async () => ({ latitude: 45, longitude: 9, lastChangedAt: 1 }),
  }
  const OWNER: CapCaller = { userId: 'alice', isAdmin: false }
  const whereOf = (model: unknown): boolean => JSON.stringify(model).includes('"where"')

  it('answers: the hero carries the Where row', async () => {
    const movement = vi.fn(async () => MOVING)
    const model = await service({ ...personal, movement }).getHeroModel({
      deviceId: 5,
      caller: OWNER,
    })
    expect(movement).toHaveBeenCalledWith(5, 'en', OWNER)
    expect(whereOf(model)).toBe(true)
  })

  it('never answers: after 3000 ms the hero is served without the row, with a tagged warning', async () => {
    vi.useFakeTimers()
    try {
      const logs: Logged[] = []
      const movement = vi.fn(() => new Promise<never>(() => undefined))
      const pending = service({ ...personal, movement }, logs).getHeroModel({
        deviceId: 5,
        caller: OWNER,
      })
      await vi.advanceTimersByTimeAsync(3000)
      const model = await pending
      expect(model).not.toBeNull()
      expect(whereOf(model)).toBe(false)
      expect(logs.some((l) => JSON.stringify(l.tags) === '{"deviceId":5}')).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('throws: the hero is served without the row, with a tagged warning', async () => {
    const logs: Logged[] = []
    const movement = vi.fn(async () => Promise.reject(new Error('geocoder down')))
    const model = await service({ ...personal, movement }, logs).getHeroModel({
      deviceId: 5,
      caller: OWNER,
    })
    expect(model).not.toBeNull()
    expect(whereOf(model)).toBe(false)
    expect(logs.some((l) => JSON.stringify(l.tags) === '{"deviceId":5}')).toBe(true)
  })

  it('a camera, and a personal device with no location binding, ask nothing', async () => {
    const movement = vi.fn(async () => MOVING)
    // A non-personal device that happens to bind `location` is not asked either.
    await service({
      ...personal,
      device: async () => ({
        type: DeviceType.Camera,
        role: 'camera',
        name: 'Cam',
        online: true,
        features: [],
      }),
      movement,
    }).getHeroModel({ deviceId: 5, caller: OWNER })
    await service({
      ...personal,
      caps: async () => [{ capName: 'battery' }],
      movement,
    }).getHeroModel({
      deviceId: 5,
      caller: OWNER,
    })
    expect(movement).not.toHaveBeenCalled()
  })

  it('a tile or a row (no locale) asks nothing; the detail asks in the caller locale', async () => {
    const movement = vi.fn(async () => MOVING)
    const svc = service({ ...personal, movement })
    await svc.getRowModels({ deviceIds: [5] })
    expect(movement).not.toHaveBeenCalled()
    await svc.getDetail({ deviceId: 5, locale: 'it', caller: OWNER })
    expect(movement).toHaveBeenCalledWith(5, 'it', OWNER)
  })
  it('forwards the caller it was given, unchanged, to the stays read', async () => {
    const movement = vi.fn(async () => MOVING)
    const admin: CapCaller = { userId: 'root', isAdmin: true, deviceBinding: 9 }
    await service({ ...personal, movement }).getDetail({ deviceId: 5, locale: 'en', caller: admin })
    expect(movement).toHaveBeenCalledWith(5, 'en', admin)
  })

  it('a call with no caller (an addon, the system) draws no Where row and never asks the stays', async () => {
    const movement = vi.fn(async () => MOVING)
    const logs: Logged[] = []
    const svc = service({ ...personal, movement }, logs)
    // The router always stamps a caller; the type says so, an in-process call may still hold none.
    // A call with no session reaches the provider without the field the type requires.
    const model = await Reflect.apply(svc.getHeroModel, svc, [{ deviceId: 5 }])
    const detail = await Reflect.apply(svc.getDetail, svc, [{ deviceId: 5, locale: 'en' }])
    expect(model).not.toBeNull()
    expect(detail).not.toBeNull()
    expect(whereOf(model)).toBe(false)
    expect(JSON.stringify(detail)).not.toContain('"where"')
    expect(movement).not.toHaveBeenCalled()
    expect(logs.filter((l) => l.level === 'warn')).toEqual([])
  })

  it('a refusal for a person who may not see it: the card without the row, debug only, no warning', async () => {
    const logs: Logged[] = []
    const movement = vi.fn(async () =>
      Promise.reject(userError('personal-device.not-owner', { id: 5 }, 'not yours')),
    )
    const model = await service({ ...personal, movement }, logs).getHeroModel({
      deviceId: 5,
      caller: { userId: 'bob', isAdmin: false },
    })
    expect(model).not.toBeNull()
    expect(whereOf(model)).toBe(false)
    expect(logs.filter((l) => l.level === 'warn')).toEqual([])
    expect(
      logs.some((l) => l.level === 'debug' && JSON.stringify(l.tags) === '{"deviceId":5}'),
    ).toBe(true)
  })
})

describe('fan oscillation controls run against the state at run time (planning#1407)', () => {
  const LIMITS = { min: -75, max: 75, step: 5, minSpan: 30 }
  const fanReader = (axes: unknown): Partial<HeroLayoutReader> => ({
    device: async () => ({
      type: DeviceType.Fan,
      role: null,
      name: 'Circulator',
      online: true,
      features: [],
    }),
    caps: async () => [{ capName: 'fan-control' }],
    slice: async () => ({
      speed: 40,
      preset: '',
      availablePresets: [],
      direction: null,
      oscillating: true,
      oscillationAxes: axes,
      lastChangedAt: 1,
    }),
  })

  it('a span names the intent: the angles are the ones of the sweep NOW', async () => {
    let sweep = { sweepFrom: -45, sweepTo: 45 }
    const svc = service({
      ...fanReader(null),
      slice: async () => ({
        speed: 40,
        preset: '',
        availablePresets: [],
        direction: null,
        oscillating: true,
        oscillationAxes: { horizontal: { oscillating: true, ...sweep, ...LIMITS } },
        lastChangedAt: 1,
      }),
    })
    const press = () =>
      svc.resolveControlCall({
        deviceId: 7,
        controlId: 'fan.oscillation.horizontal.span',
        value: '60',
        locale: 'en',
      })
    expect(await press()).toMatchObject({
      status: 'ok',
      call: {
        method: 'setOscillationAxis',
        args: { axis: 'horizontal', sweepFrom: -30, sweepTo: 30 },
      },
    })
    sweep = { sweepFrom: 0, sweepTo: 60 }
    expect(await press()).toMatchObject({
      call: { args: { axis: 'horizontal', sweepFrom: 0, sweepTo: 60 } },
    })
  })

  it('an axis linked in Customize by one leaf reaches the model and is run', async () => {
    const svc = service(fanReader({ horizontal: { angle: 20, ...LIMITS } }))
    const model = await svc.getHeroModel({ caller: SESSION, deviceId: 7 })
    expect(model?.oscillation?.[0]).toMatchObject({ axis: 'horizontal', oscillating: null })
    expect(model?.oscillation?.[0]?.fixed).toEqual({ value: 20, minus: 15, plus: 25 })
    expect(
      await svc.resolveControlCall({
        deviceId: 7,
        controlId: 'fan.oscillation.horizontal.angle',
        value: 1,
        locale: 'en',
      }),
    ).toMatchObject({ status: 'ok', call: { args: { axis: 'horizontal', angle: 25 } } })
  })

  it('a caller who may not actuate gets stale, and a stale press at a limit has no effect', async () => {
    const svc = service(
      fanReader({ horizontal: { oscillating: true, sweepFrom: -75, sweepTo: 45, ...LIMITS } }),
    )
    expect(
      await svc.resolveControlCall({
        deviceId: 7,
        canActuate: false,
        controlId: 'fan.oscillation.horizontal',
        value: 'off',
        locale: 'en',
      }),
    ).toEqual({ status: 'refused', reason: 'stale' })
    expect(
      await svc.resolveControlCall({
        deviceId: 7,
        controlId: 'fan.oscillation.horizontal.from',
        value: -1,
        locale: 'en',
      }),
    ).toEqual({ status: 'refused', reason: 'stale' })
  })
})
