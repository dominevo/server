import { DeviceFeature, DeviceRole, DeviceType, SWITCH_DEFAULT_OPTIONS } from '@dominevo/types'
import type { CapCaller, IScopedLogger, TileChoice } from '@dominevo/types'
import { frameworkCatalogLookup } from '@dominevo/types/node'
import { describe, expect, it } from 'vitest'
import { HeroLayoutService, type HeroLayoutReader } from '../hero-layout-service.js'

interface Logged {
  readonly message: string
  readonly tags: unknown
}

const SESSION: CapCaller = { userId: 'alice', isAdmin: false }

function logger(into: Logged[]): IScopedLogger {
  const line = (message: string, ctx?: { tags?: unknown }): void => {
    into.push({ message, tags: ctx?.tags })
  }
  const self: IScopedLogger = {
    debug: () => undefined,
    info: () => undefined,
    warn: line,
    error: line,
    child: () => self,
    withTags: () => self,
  }
  return self
}

function service(
  tileChoice: TileChoice | null,
  logs: Logged[],
  clock: { now: number } = { now: 1_700_000_000_000 },
): HeroLayoutService {
  const reader: Partial<HeroLayoutReader> = {}
  return new HeroLayoutService({
    logger: logger(logs),
    now: () => clock.now,
    lookups: frameworkCatalogLookup,
    reader: {
      device: async () => ({
        type: DeviceType.Switch,
        role: DeviceRole.SwitchHeater,
        name: 'Stove',
        online: true,
        features: [],
        tileChoice,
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

const ask = (s: HeroLayoutService) => s.getDetail({ caller: SESSION, deviceId: 7, locale: 'en' })

describe('the operator tile choice in the hero service', () => {
  it('serves the picker options and the stored choice of a device', async () => {
    const stored: TileChoice = { primaryControl: 'turnOn' }
    const options = await service(stored, []).getTileChoiceOptions({
      deviceId: 7,
      locale: 'en',
    })
    expect(options?.stored).toEqual(stored)
    expect(options?.controls.map((c) => c.id)).toContain('turnOn')
    expect(options?.stale).toEqual([])
  })

  it('a stored key that no longer exists renders as automatic, logs one tagged line per window, and keeps the choice', async () => {
    const logs: Logged[] = []
    const clock = { now: 1_700_000_000_000 }
    const stored: TileChoice = { primaryValue: 'measurement:gone' }
    const s = service(stored, logs, clock)
    const auto = await ask(service(null, []))
    const detail = await ask(s)
    expect(detail?.tile.value).toEqual(auto?.tile.value)
    await ask(s)
    expect(logs).toHaveLength(1)
    expect(logs[0]?.tags).toEqual({ deviceId: 7 })
    clock.now += 11 * 60_000
    await ask(s)
    expect(logs).toHaveLength(2)
    const options = await s.getTileChoiceOptions({ deviceId: 7, locale: 'en' })
    expect(options?.stored).toEqual(stored)
    expect(options?.stale).toEqual(['measurement:gone'])
  })

  it('a valid choice logs nothing', async () => {
    const logs: Logged[] = []
    await ask(service({ primaryControl: 'turnOn' }, logs))
    expect(logs).toEqual([])
  })
})

describe('a container choice reaches the child that stands in for it, on every read', () => {
  const CONTAINER = 100
  const CHILD = 7
  interface Rig {
    readonly svc: HeroLayoutService
    readonly logs: Logged[]
  }
  const rig = (
    child: {
      type: DeviceType
      caps: string[]
      slice: Record<string, unknown>
      features?: DeviceFeature[]
    },
    choices: { container?: TileChoice; child?: TileChoice },
  ): Rig => {
    const logs: Logged[] = []
    const svc = new HeroLayoutService({
      logger: logger(logs),
      now: () => 1_700_000_000_000,
      lookups: frameworkCatalogLookup,
      reader: {
        device: async (id) =>
          id === CONTAINER
            ? {
                type: DeviceType.Container,
                role: null,
                name: 'Box',
                online: true,
                features: [],
                tileChoice: choices.container ?? null,
              }
            : {
                type: child.type,
                role: null,
                name: 'Child',
                online: true,
                features: child.features ?? [],
                tileChoice: choices.child ?? null,
              },
        caps: async () => child.caps.map((capName) => ({ capName })),
        slice: async (_id, cap) => child.slice[cap],
        remoteCommands: async () => 0,
        switchOptions: async () => SWITCH_DEFAULT_OPTIONS,
        powerSupplySettable: async () => true,
      },
    })
    return { svc, logs }
  }
  const ALARM = {
    type: DeviceType.AlarmPanel,
    caps: ['alarm-panel'],
    slice: {
      'alarm-panel': {
        state: 'disarmed',
        availableModes: ['home', 'away', 'night'],
        codeRequired: false,
        lastChangedAt: 1,
      },
    },
  }
  const LIGHT = {
    type: DeviceType.Light,
    caps: ['switch', 'brightness'],
    slice: {
      switch: { on: true, lastChangedAt: 1 },
      brightness: { level: 40, lastChangedAt: 1 },
    },
  }
  const item = (withChoice: boolean) => ({
    deviceId: CHILD,
    ref: { kind: 'device' as const, deviceId: CHILD },
    authority: CHILD,
    ...(withChoice ? { choiceFrom: CONTAINER } : {}),
  })

  it('an arm mode the armed panel does not project stays stale, with the choice and without it', async () => {
    const armed = {
      ...ALARM,
      slice: { 'alarm-panel': { ...ALARM.slice['alarm-panel'], state: 'armed_away' } },
    }
    const { svc } = rig(armed, { container: { primaryControl: 'armHome' } })
    for (const choiceFrom of [CONTAINER, undefined]) {
      const run = await svc.resolveTileCall({
        deviceId: CHILD,
        ...(choiceFrom === undefined ? {} : { choiceFrom }),
        action: 'armHome',
        locale: 'en',
      })
      expect(run).toEqual({ status: 'refused', reason: 'stale' })
    }
  })

  it('the list, the detail and the run agree on a chosen primary of another group', async () => {
    const { svc } = rig(ALARM, { container: { primaryControl: 'armHome' } })
    const [listed] = await svc.getTiles({ items: [item(true)], locale: 'en' })
    expect(listed?.primary?.id).toBe('armHome')
    expect(listed?.choiceFrom).toBe(CONTAINER)

    const detail = await svc.getDetail({
      caller: SESSION,
      deviceId: CHILD,
      choiceFrom: CONTAINER,
      locale: 'en',
    })
    expect(detail?.tile).toEqual(listed)

    const run = await svc.resolveTileCall({
      deviceId: CHILD,
      choiceFrom: CONTAINER,
      action: 'armHome',
      locale: 'en',
    })
    expect(run.status).toBe('ok')
    // The child opened on its own has no choice: armHome is no primary of its own, but a disarmed
    // panel offers every arm mode in its row (planning#1422), so the press stays a legitimate one.
    const alone = await svc.getTiles({
      items: [{ ...item(false) }],
      locale: 'en',
    })
    expect(alone[0]?.primary?.id).toBe('armAway')
    expect(alone[0]?.choiceFrom).toBeUndefined()
  })

  it('a chosen secondary the automatic cut dropped is drawn, and a control run answers the same tile', async () => {
    const { svc } = rig(LIGHT, { container: { secondaryControls: [] } })
    const [auto] = await svc.getTiles({ items: [item(false)], locale: 'en' })
    const [listed] = await svc.getTiles({ items: [item(true)], locale: 'en' })
    expect(auto?.secondary.length).toBeGreaterThan(0)
    expect(listed?.secondary).toEqual([])
    const control = await svc.resolveControlCall({
      deviceId: CHILD,
      choiceFrom: CONTAINER,
      controlId: 'brightness.level',
      value: 80,
      locale: 'en',
    })
    expect(control.status === 'ok' ? control.tile : null).toEqual(listed)
  })

  it('the child read on its own keeps its own choice, not the container’s', async () => {
    const { svc } = rig(LIGHT, {
      container: { secondaryControls: [] },
      child: { secondaryControls: ['setLevel'] },
    })
    const [alone] = await svc.getTiles({ items: [item(false)], locale: 'en' })
    const [through] = await svc.getTiles({ items: [item(true)], locale: 'en' })
    expect(alone?.secondary.map((s) => s.type)).toContain('level')
    expect(through?.secondary).toEqual([])
  })

  it('a container’s own model never reads the choice that is about its child', async () => {
    const { svc, logs } = rig(ALARM, { container: { primaryValue: 'measurement:power' } })
    await svc.getDetail({ caller: SESSION, deviceId: CONTAINER, locale: 'en' })
    expect(logs).toEqual([])
  })

  describe("the caller's own choice (planning#1543)", () => {
    it('wins over the choice of the container and over the one of the child, on every read', async () => {
      const { svc } = rig(ALARM, {
        container: { primaryControl: 'armAway' },
        child: { primaryControl: 'armAway' },
      })
      const ownChoice: TileChoice = { primaryControl: 'armHome' }
      for (const through of [true, false]) {
        const from = through ? { choiceFrom: CONTAINER } : {}
        const [listed] = await svc.getTiles({
          items: [{ ...item(through), ownChoice }],
          locale: 'en',
        })
        expect(listed?.primary?.id).toBe('armHome')
        const detail = await svc.getDetail({
          caller: SESSION,
          deviceId: CHILD,
          ...from,
          ownChoice,
          locale: 'en',
        })
        expect(detail?.tile).toEqual(listed)
        const run = await svc.resolveTileCall({
          deviceId: CHILD,
          ...from,
          ownChoice,
          action: 'armHome',
          locale: 'en',
        })
        expect(run.status === 'ok' ? run.tile : null).toEqual(listed)
      }
    })

    it('a detail control runs whatever the choice; the tile it answers follows it', async () => {
      const { svc } = rig(LIGHT, {})
      const control = {
        deviceId: CHILD,
        controlId: 'brightness.level',
        value: 80,
        locale: 'en' as const,
      }
      const plain = await svc.resolveControlCall(control)
      const own = await svc.resolveControlCall({ ...control, ownChoice: { secondaryControls: [] } })
      expect(plain.status === 'ok' ? plain.tile.secondary.length : 0).toBeGreaterThan(0)
      expect(own.status === 'ok' ? own.tile.secondary : null).toEqual([])
      expect(own.status === 'ok' ? own.call : null).toEqual(
        plain.status === 'ok' ? plain.call : undefined,
      )
    })

    it('a key no longer offered falls back to the stored choice and is no stale stored key', async () => {
      const { svc, logs } = rig(ALARM, { child: { primaryControl: 'armHome' } })
      const [tile] = await svc.getTiles({
        items: [{ ...item(false), ownChoice: { primaryControl: 'dock' } }],
        locale: 'en',
      })
      expect(tile?.primary?.id).toBe('armHome')
      expect(logs).toEqual([])
    })

    it('a value stays readable at every level: the chosen control reading is drawn view-only too', async () => {
      const { svc } = rig(LIGHT, {})
      const ownChoice: TileChoice = { primaryValue: 'control:setLevel' }
      const read = async (canActuate: boolean, own: boolean) => {
        const scope = own ? { ownChoice } : {}
        const [tile] = await svc.getTiles({
          items: [{ ...item(false), ...scope }],
          canActuate,
          locale: 'en',
        })
        const detail = await svc.getDetail({
          caller: SESSION,
          deviceId: CHILD,
          ...scope,
          canActuate,
          locale: 'en',
        })
        expect(detail?.tile).toEqual(tile)
        return tile
      }
      expect((await read(true, true))?.value?.text).toBe('40%')
      const gated = await read(false, true)
      const plain = await read(false, false)
      // Only the value: the tile is the view-only one in everything else.
      expect(plain?.value).toBeNull()
      expect(gated).toEqual({ ...plain, value: gated?.value })
      expect(gated?.value?.text).toBe('40%')
    })

    it('a household choice of a control reading stays what it was on a view-only tile', async () => {
      const { svc } = rig(LIGHT, { child: { primaryValue: 'control:setLevel' } })
      const ask = { canActuate: false, locale: 'en' as const }
      const [stored] = await svc.getTiles({ items: [item(false)], ...ask })
      const [other] = await svc.getTiles({
        items: [{ ...item(false), ownChoice: { primaryControl: 'turnOn' } }],
        ...ask,
      })
      expect(stored?.value).toBeNull()
      expect(other).toEqual(stored)
    })

    it('a view-only read draws no control through it', async () => {
      const { svc } = rig(LIGHT, {})
      const [tile] = await svc.getTiles({
        items: [
          {
            ...item(false),
            ownChoice: { primaryControl: 'turnOn', secondaryControls: ['setLevel'] },
          },
        ],
        canActuate: false,
        locale: 'en',
      })
      expect(tile?.primary).toBeNull()
      expect(tile?.secondary).toEqual([])
    })
  })

  it('names the commands the device offers now behind each control, at every level', async () => {
    const ask = { deviceId: CHILD, locale: 'en' as const }
    const calls = async (kind: Parameters<typeof rig>[0], canActuate: boolean) => {
      const options = await rig(kind, {}).svc.getTileChoiceOptions({ ...ask, canActuate })
      return options?.controlCalls
    }
    const light = [
      { id: 'turnOn', calls: [{ cap: 'switch', method: 'setState' }] },
      { id: 'setLevel', calls: [{ cap: 'brightness', method: 'setBrightness' }] },
    ]
    expect(await calls(LIGHT, true)).toEqual(light)
    expect(await calls(LIGHT, false)).toEqual(light)
    const lock = {
      type: DeviceType.Lock,
      caps: ['lock-control'],
      slice: { 'lock-control': { state: 'locked', lastChangedAt: 1 } },
    }
    expect((await calls(lock, true))?.find((c) => c.id === 'lock')?.calls).toEqual([
      { cap: 'lock-control', method: 'unlock' },
    ])
    // An alarm takes its mode as an arm action, not as a picker.
    expect((await calls(ALARM, false))?.find((c) => c.id === 'setMode')?.calls).toEqual([
      { cap: 'alarm-panel', method: 'arm' },
    ])
  })

  it('the picker names the automatic pick, not the stored one, as automatic', async () => {
    const CLIMATE = {
      type: DeviceType.Sensor,
      caps: ['temperature-sensor', 'humidity-sensor'],
      slice: {
        'temperature-sensor': { temperature: 21, lastFetchedAt: 1 },
        'humidity-sensor': { humidity: 40, lastFetchedAt: 1 },
      },
    }
    const ask = { deviceId: CHILD, locale: 'en' as const }
    const plain = await rig(CLIMATE, {}).svc.getTileChoiceOptions(ask)
    const stored: TileChoice = { primaryValue: 'measurement:humidity' }
    const options = await rig(CLIMATE, { child: stored }).svc.getTileChoiceOptions(ask)
    expect(options?.stored).toEqual(stored)
    expect(options?.stale).toEqual([])
    expect(options?.automatic).toEqual(plain?.automatic)
    expect(options?.values).toEqual(plain?.values)
  })
})
