import {
  type AccessoryChildSpec,
  type DeviceContext,
  DeviceRole,
  DeviceType,
  EventCategory,
  type IDeviceRuntimeState,
} from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ZigbeeDevice } from '../z2m-device.js'
import { planZ2mDevice } from '../z2m-exposes.js'
import { z2mHub } from '../z2m-hub.js'
import type { Z2mExpose } from '../z2m-protocol.js'
import {
  bulbExposes,
  buttonExposes,
  contactSensorExposes,
  knobExposes,
  lockExposes,
  shutterExposes,
  weatherSensorExposes,
} from './fixtures/z2m-fixtures.js'
import { FakeNet, ManualTimers, recordingLogger } from './fakes.js'

const INTEGRATION = 'z2m-1'

function listing(ieee: string, name: string, exposes: readonly Z2mExpose[]) {
  return {
    ieee_address: ieee,
    type: 'EndDevice',
    network_address: 1,
    supported: true,
    friendly_name: name,
    disabled: false,
    definition: { model: 'X', vendor: 'V', exposes },
    interviewing: false,
    interview_completed: true,
  }
}

interface Harness {
  readonly device: ZigbeeDevice
  readonly net: FakeNet
  readonly emitted: unknown[]
  readonly providers: Map<string, Record<string, (...args: never[]) => Promise<unknown>>>
  readonly slice: (cap: string) => unknown
  readonly setRole: ReturnType<typeof vi.fn>
  readonly warn: ReturnType<typeof vi.fn>
  readonly debug: ReturnType<typeof vi.fn>
  readonly reprobe: ReturnType<typeof vi.fn>
  readonly persist: ReturnType<typeof vi.fn<(saved?: { firmware?: boolean }) => Promise<void>>>
  readonly setName: ReturnType<typeof vi.fn>
}

/** What the device-manager holds for the device under test, and the name its config stored last. */
interface NameSetup {
  readonly storedFriendlyName?: string
  /** The device's stored config already says its server offers firmware updates. */
  readonly storedFirmware?: boolean
  /** The device-manager rows of the addon (a flat `#update` device adopted earlier), or a failing read. */
  readonly onListPersisted?: () => void
  readonly persistedRows?: readonly { readonly stableId: string }[] | 'fail'
  /** The server lists the device with `supports_ota`. */
  readonly supportsOta?: boolean
  readonly meta?: { readonly name: string; readonly userNamed?: boolean }
}

/**
 * Wire one device to a session over a fake socket. The cast is the documented test boundary: the real
 * DeviceContext is the kernel's and cannot be built in a unit test.
 */
async function setup(
  type: DeviceType,
  ieee: string,
  name: string,
  exposes: readonly Z2mExpose[],
  role: string | null = null,
  storedPlan?: unknown,
  names: NameSetup = {},
): Promise<Harness> {
  const plan = storedPlan !== undefined ? storedPlan : planZ2mDevice(exposes)
  let runtime: IDeviceRuntimeState | null = null
  const emitted: unknown[] = []
  const providers: Harness['providers'] = new Map()
  const setRole = vi.fn(async () => {})
  const persist = vi.fn<(saved?: { firmware?: boolean }) => Promise<void>>(async () => {})
  const setName = vi.fn(async (_input: unknown) => ({}))
  const warn = vi.fn()
  const debug = vi.fn()
  const ctx = {
    id: 9,
    stableId: `provider-zigbee-z2m:${INTEGRATION}:${ieee}`,
    parentDeviceId: null,
    deviceMeta: {
      type,
      name: 'T',
      location: null,
      disabled: false,
      addonId: 'provider-zigbee-z2m',
      metadata: {},
      ...(role !== null ? { role } : {}),
    },
    persistedConfig: {
      equipment: ieee,
      integrationId: INTEGRATION,
      plan,
      ...(names.storedFriendlyName !== undefined ? { friendlyName: names.storedFriendlyName } : {}),
      ...(names.storedFirmware === true ? { firmware: true } : {}),
    },
    initialRuntimeState: {},
    eventBus: {
      emit: (e: unknown) => emitted.push(e),
      subscribe: vi.fn(() => () => {}),
      getRecent: vi.fn(() => []),
    },
    persistConfig: persist,
    fetchDevice: vi.fn(async () => ({
      deviceState: { setCapSlice: vi.fn(async () => {}) },
    })),
    devices: {},
    bindRuntimeState: (rs: IDeviceRuntimeState) => {
      runtime = rs
    },
    registerNativeCap: vi.fn((cap: { name: string; runtimeState?: unknown }, provider: never) => {
      providers.set(cap.name, provider)
      if (cap.runtimeState && runtime) {
        runtime.installCapSchema(
          cap.name,
          cap.runtimeState as Parameters<IDeviceRuntimeState['installCapSchema']>[1],
        )
      }
    }),
    api: {
      deviceManager: {
        registerDevice: { mutate: vi.fn(async () => ({})) },
        setMetadata: { mutate: vi.fn(async () => {}) },
        setRole: { mutate: setRole },
        loadMeta: {
          query: vi.fn(async () => names.meta ?? { name: 'T', userNamed: true }),
        },
        setName: { mutate: setName },
        listPersistedByAddon: {
          query: vi.fn(async () => {
            names.onListPersisted?.()
            if (names.persistedRows === 'fail') throw new Error('device-manager down')
            return names.persistedRows ?? []
          }),
        },
      },
    },
    logger: {
      debug,
      info: vi.fn(),
      warn,
      error: vi.fn(),
      child: vi.fn(),
      withTags: vi.fn(),
    },
  } as unknown as DeviceContext
  const net = new FakeNet()
  z2mHub.connect(
    INTEGRATION,
    { host: 'z2m.lan', port: 8080, tls: false, token: null },
    recordingLogger(),
    {
      factory: net.factory,
      timers: new ManualTimers(),
    },
  )
  net.last.open()
  net.last.push('bridge/state', { state: 'online' })
  net.last.push('bridge/devices', [
    names.supportsOta === true
      ? {
          ...listing(ieee, name, exposes),
          definition: { ...listing(ieee, name, exposes).definition, supports_ota: true },
        }
      : listing(ieee, name, exposes),
  ])
  const device = new ZigbeeDevice(ctx)
  const reprobe = vi.fn(async () => {})
  device._kernelReprobe = reprobe
  await device.onProbe()
  await device.onActivate()
  return {
    device,
    net,
    emitted,
    providers,
    setRole,
    warn,
    debug,
    reprobe,
    persist,
    setName,
    slice: (cap) => {
      if (runtime === null) throw new Error('runtime state not bound')
      return runtime.getCapState(cap)
    },
  }
}

afterEach(() => z2mHub.disconnectAll())

function presses(h: Harness): unknown[] {
  return h.emitted.filter(
    (e) =>
      typeof e === 'object' &&
      e !== null &&
      'category' in e &&
      e.category === EventCategory.EventEmitted,
  )
}

const DOOR = '0x00158d0001a2b3c4'

describe('ZigbeeDevice readings', () => {
  it('fills temperature, humidity, pressure and battery from one state message', async () => {
    const h = await setup(DeviceType.Sensor, '0x1', 'weather', weatherSensorExposes)
    h.net.last.push('weather', {
      temperature: 21.5,
      humidity: 48,
      pressure: 1013,
      battery: 87,
    })
    expect(h.slice('temperature-sensor')).toMatchObject({ temperature: 21.5 })
    expect(h.slice('humidity-sensor')).toMatchObject({ humidity: 48 })
    expect(h.slice('pressure-sensor')).toMatchObject({ pressure: 1013 })
    expect(h.slice('battery')).toMatchObject({ level: 87 })
  })

  it('leaves a reading unknown, never zero, until the device reports it (D393)', async () => {
    const h = await setup(DeviceType.Sensor, '0x1', 'weather', weatherSensorExposes)
    expect(h.slice('temperature-sensor')).toMatchObject({ temperature: null })
    h.net.last.push('weather', { humidity: 40 })
    expect(h.slice('temperature-sensor')).toMatchObject({ temperature: null })
  })

  it('reads the inverted contact polarity: contact false means open', async () => {
    const h = await setup(DeviceType.Sensor, DOOR, 'door', contactSensorExposes)
    h.net.last.push('door', { contact: false })
    expect(h.slice('contact')).toMatchObject({ entryOpen: true })
    h.net.last.push('door', { contact: true })
    expect(h.slice('contact')).toMatchObject({ entryOpen: false })
  })

  it('scales a bulb brightness from the device scale to a percentage', async () => {
    const h = await setup(DeviceType.Light, '0x2', 'lamp', bulbExposes)
    h.net.last.push('lamp', { state: 'ON', brightness: 127, color_temp: 300 })
    expect(h.slice('switch')).toMatchObject({ on: true })
    expect(h.slice('brightness')).toMatchObject({ level: 50 })
    expect(h.slice('color')).toMatchObject({ colorTemperature: 300 })
  })

  it('reports a lock that is not fully locked as unlocked', async () => {
    const h = await setup(DeviceType.Lock, '0x3', 'front_lock', lockExposes)
    h.net.last.push('front_lock', {
      state: 'LOCK',
      lock_state: 'not_fully_locked',
    })
    expect(h.slice('lock-control')).toMatchObject({ state: 'unlocked' })
  })

  it('reads the shutter position and state', async () => {
    const h = await setup(DeviceType.Cover, '0x4', 'shutter', shutterExposes)
    h.net.last.push('shutter', { state: 'OPEN', position: 100 })
    expect(h.slice('cover')).toMatchObject({ state: 'open', position: 100 })
  })
})

/** The specs of an answer, whichever shape (a plain list, or a typed read's children). */
function childrenOf(h: Harness): readonly AccessoryChildSpec[] {
  const answer = h.device.getAccessoryChildren()
  if ('kind' in answer) return answer.kind === 'complete' ? answer.children : (answer.known ?? [])
  return answer
}

describe('ZigbeeDevice select children', () => {
  const OLD_PLAN = (() => {
    const { selects: _selects, ...rest } = planZ2mDevice(knobExposes) ?? {
      selects: [],
    }
    return rest
  })()

  it('declares one Control select child per writable enum, linked to the device', async () => {
    const h = await setup(DeviceType.EventEmitter, '0x6', 'knob', knobExposes)
    const [child, ...rest] = childrenOf(h)
    expect(rest).toEqual([])
    expect(child?.stableIdSuffix).toBe('select-operation_mode')
    expect(child?.meta).toMatchObject({
      type: DeviceType.Control,
      role: DeviceRole.SelectControl,
      linkDeviceId: 9,
    })
    expect(child?.config).toMatchObject({
      ieee: '0x6',
      property: 'operation_mode',
      options: ['command', 'event'],
    })
  })

  it('a device stored before selects existed is re-planned from its live exposes, and reconciles its children', async () => {
    const h = await setup(DeviceType.EventEmitter, '0x6', 'knob', knobExposes, null, OLD_PLAN)
    expect(childrenOf(h)).toHaveLength(1)
    expect(h.reprobe).toHaveBeenCalledTimes(1)
  })

  it('does not reconcile again when the plan already carries its selects', async () => {
    const h = await setup(DeviceType.EventEmitter, '0x6', 'knob', knobExposes)
    expect(h.reprobe).not.toHaveBeenCalled()
  })

  it('a device with no writable enum has no child', async () => {
    const h = await setup(DeviceType.Sensor, '0x1', 'weather', weatherSensorExposes)
    expect(childrenOf(h)).toEqual([])
  })
})

describe('ZigbeeDevice firmware child', () => {
  const STABLE = `provider-zigbee-z2m:${INTEGRATION}:0x1`

  /** The kernel's reprobe, which a freshly learned firmware flag asks for. */
  async function firmwareSpecAfterReprobe(h: Harness) {
    await h.device.onProbe()
    return firmwareSpec(h)
  }

  function firmwareSpec(h: Harness) {
    return childrenOf(h).find((c) => c.stableIdSuffix === 'update')
  }

  it('declares an Update child, linked to the device, when the server lists firmware support', async () => {
    const h = await setup(DeviceType.Sensor, '0x1', 'door', contactSensorExposes, null, undefined, {
      supportsOta: true,
    })
    const child = await firmwareSpecAfterReprobe(h)
    expect(child?.meta).toMatchObject({ type: DeviceType.Update, linkDeviceId: 9 })
    expect(child?.config).toMatchObject({ equipment: '0x1#update', integrationId: INTEGRATION })
  })

  it('learns the firmware from the live listing, persists it and reconciles', async () => {
    const h = await setup(DeviceType.Sensor, '0x1', 'door', contactSensorExposes, null, undefined, {
      supportsOta: true,
    })
    expect(h.reprobe).toHaveBeenCalledTimes(1)
    await vi.waitFor(() =>
      expect(h.persist.mock.calls.map(([saved]) => saved?.firmware)).toContain(true),
    )
  })

  it('keeps the child declared from the stored flag before the server has listed the device', async () => {
    const h = await setup(DeviceType.Sensor, '0x1', 'door', contactSensorExposes, null, undefined, {
      storedFirmware: true,
    })
    expect(firmwareSpec(h)).toBeDefined()
  })

  it('reads the device-manager rows only for a device with firmware', async () => {
    const reads = vi.fn()
    await setup(DeviceType.Sensor, '0x1', 'door', contactSensorExposes, null, undefined, {
      onListPersisted: reads,
    })
    expect(reads).not.toHaveBeenCalled()
    await setup(DeviceType.Sensor, '0x1', 'door', contactSensorExposes, null, undefined, {
      storedFirmware: true,
      onListPersisted: reads,
    })
    expect(reads).toHaveBeenCalledTimes(1)
  })

  it('declares none for a device without firmware updates', async () => {
    const h = await setup(DeviceType.Sensor, '0x1', 'door', contactSensorExposes)
    expect(firmwareSpec(h)).toBeUndefined()
  })

  it('does not duplicate a flat #update device adopted earlier', async () => {
    const h = await setup(DeviceType.Sensor, '0x1', 'door', contactSensorExposes, null, undefined, {
      supportsOta: true,
      persistedRows: [{ stableId: `${STABLE}#update` }],
    })
    expect(await firmwareSpecAfterReprobe(h)).toBeUndefined()
  })

  it('answers unknown, never a shrinking list, when the device-manager read fails', async () => {
    const h = await setup(DeviceType.Sensor, '0x1', 'door', contactSensorExposes, null, undefined, {
      supportsOta: true,
      persistedRows: 'fail',
    })
    const answer = h.device.getAccessoryChildren()
    expect(Array.isArray(answer)).toBe(false)
    expect(answer).toMatchObject({ kind: 'unknown' })
  })
})

describe('ZigbeeDevice commands', () => {
  it('sends the on/off value the device declares, to its friendly name', async () => {
    const h = await setup(DeviceType.Light, '0x2', 'lamp', bulbExposes)
    await h.providers.get('switch')?.['setState']?.({ on: false } as never)
    expect(h.net.last.sentEnvelopes().at(-1)).toEqual({
      topic: 'lamp/set',
      payload: { state: 'OFF' },
    })
  })

  it('scales a brightness percentage back to the device scale', async () => {
    const h = await setup(DeviceType.Light, '0x2', 'lamp', bulbExposes)
    await h.providers.get('brightness')?.['setBrightness']?.({ level: 50 } as never)
    expect(h.net.last.sentEnvelopes().at(-1)).toEqual({
      topic: 'lamp/set',
      payload: { brightness: 127 },
    })
  })

  it('opens, closes and positions a shutter', async () => {
    const h = await setup(DeviceType.Cover, '0x4', 'shutter', shutterExposes)
    await h.providers.get('cover')?.['open']?.({} as never)
    await h.providers.get('cover')?.['setPosition']?.({ position: 30 } as never)
    expect(h.net.last.sentEnvelopes().map((e) => e.payload)).toEqual([
      { state: 'OPEN' },
      { position: 30 },
    ])
  })

  it('locks with the value the lock declares', async () => {
    const h = await setup(DeviceType.Lock, '0x3', 'front_lock', lockExposes)
    await h.providers.get('lock-control')?.['lock']?.({} as never)
    expect(h.net.last.sentEnvelopes().at(-1)?.payload).toEqual({
      state: 'LOCK',
    })
  })

  it('refuses a command while the socket is down instead of pretending it was sent', async () => {
    const h = await setup(DeviceType.Light, '0x2', 'lamp', bulbExposes)
    h.net.last.drop()
    await expect(h.providers.get('switch')?.['setState']?.({ on: true } as never)).rejects.toThrow(
      'not connected',
    )
  })
})

describe('ZigbeeDevice presence', () => {
  it('is online only while the socket is up, the bridge is online and the device is available', async () => {
    const h = await setup(DeviceType.Sensor, DOOR, 'door', contactSensorExposes)
    expect(h.device.online).toBe(true)
    h.net.last.push('door/availability', { state: 'offline' })
    expect(h.device.online).toBe(false)
    h.net.last.push('door/availability', { state: 'online' })
    expect(h.device.online).toBe(true)
    h.net.last.push('bridge/state', { state: 'offline' })
    expect(h.device.online).toBe(false)
    h.net.last.push('bridge/state', { state: 'online' })
    h.net.last.drop()
    expect(h.device.online).toBe(false)
  })

  it('stamps the role of its primary function once, and not over an operator choice', async () => {
    const fresh = await setup(DeviceType.Sensor, DOOR, 'door', contactSensorExposes)
    expect(fresh.setRole).toHaveBeenCalledWith({
      deviceId: 9,
      role: 'contact-sensor',
    })
    z2mHub.disconnectAll()
    const chosen = await setup(DeviceType.Sensor, DOOR, 'door', contactSensorExposes, 'door')
    expect(chosen.setRole).not.toHaveBeenCalled()
  })
})

describe('ZigbeeDevice buttons', () => {
  it('fires an event for a press and not for the state replayed on connect', async () => {
    const h = await setup(DeviceType.EventEmitter, '0x5', 'button', buttonExposes)
    h.net.last.push('button', { action: 'single', battery: 90 }) // the snapshot
    expect(presses(h)).toHaveLength(0)
    h.net.last.push('button', { action: 'double' })
    expect(presses(h)).toHaveLength(1)
    expect(presses(h)[0]).toMatchObject({
      category: EventCategory.EventEmitted,
      data: { eventType: 'double' },
    })
    h.net.last.push('button', { battery: 89 }) // merged state still holds `double`: not a second press
    expect(presses(h)).toHaveLength(1)
  })
})

describe('ZigbeeDevice observed actions (planning#982)', () => {
  const eventTypes = (h: Harness): unknown =>
    (h.slice('event-emitter') as { eventTypes: string[] }).eventTypes

  it('persists an action the exposes never listed, and the slice carries it', async () => {
    const h = await setup(DeviceType.EventEmitter, '0x7', 'button', buttonExposes)
    h.net.last.push('button', { action: 'single' }) // the snapshot
    h.net.last.push('button', { action: 'knob_press' })
    expect(eventTypes(h)).toContain('knob_press')
    const stored = h.persist.mock.calls.map((c) => JSON.stringify(c))
    expect(stored.some((c) => c.includes('"observedActions":["knob_press"]'))).toBe(true)
  })

  it('a fresh instance and a re-plan from the same exposes keep it', async () => {
    const first = await setup(DeviceType.EventEmitter, '0x7', 'button', buttonExposes)
    first.net.last.push('button', { action: 'single' })
    first.net.last.push('button', { action: 'knob_press' })
    const saved: unknown = first.persist.mock.calls.at(-1)?.[0]
    const plan =
      typeof saved === 'object' && saved !== null && 'plan' in saved ? saved.plan : undefined
    expect(plan).toBeDefined()
    z2mHub.disconnectAll()
    const second = await setup(DeviceType.EventEmitter, '0x7', 'button', buttonExposes, null, plan)
    expect(eventTypes(second)).toContain('knob_press')
    second.net.last.push('bridge/devices', [listing('0x7', 'button', buttonExposes)])
    expect(eventTypes(second)).toContain('knob_press')
  })
})

describe('ZigbeeDevice one press, one event (planning#929)', () => {
  afterEach(() => vi.useRealTimers())

  it('a second onActivate leaves one device listener, not two', async () => {
    const h = await setup(DeviceType.EventEmitter, '0x6', 'button', buttonExposes)
    const real = z2mHub.subscribeDevice.bind(z2mHub)
    let live = 0
    vi.spyOn(z2mHub, 'subscribeDevice').mockImplementation((...args) => {
      live++
      const unsub = real(...args)
      return () => {
        live--
        unsub()
      }
    })
    await h.device.onActivate()
    await h.device.onActivate()
    expect(live).toBe(1)
    vi.restoreAllMocks()
  })

  it('drops an identical action repeated inside the window, and says so', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const h = await setup(DeviceType.EventEmitter, '0x7', 'button', buttonExposes)
    h.net.last.push('button', { action: 'single' }) // the snapshot
    h.net.last.push('button', { action: 'double' })
    vi.advanceTimersByTime(3)
    h.net.last.push('button', { action: 'double' })
    expect(presses(h)).toHaveLength(1)
    expect(h.debug).toHaveBeenCalledWith(
      expect.stringContaining('repeated action'),
      expect.objectContaining({ tags: { deviceId: 9 } }),
    )
  })

  it('fires a different action inside the window, and the same one after it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const h = await setup(DeviceType.EventEmitter, '0x8', 'button', buttonExposes)
    h.net.last.push('button', { action: 'single' }) // the snapshot
    h.net.last.push('button', { action: 'double' })
    vi.advanceTimersByTime(10)
    h.net.last.push('button', { action: 'single' })
    expect(presses(h)).toHaveLength(2)
    vi.advanceTimersByTime(200)
    h.net.last.push('button', { action: 'single' })
    expect(presses(h)).toHaveLength(3)
  })
})

describe('ZigbeeDevice dedupe keys on the whole action (planning#929)', () => {
  afterEach(() => vi.useRealTimers())

  async function pushTwice(
    first: Record<string, unknown>,
    second: Record<string, unknown>,
  ): Promise<number> {
    vi.useFakeTimers({ toFake: ['Date'] })
    const h = await setup(DeviceType.EventEmitter, '0x9', 'button', buttonExposes)
    h.net.last.push('button', { action: 'snapshot' })
    h.net.last.push('button', first)
    vi.advanceTimersByTime(40)
    h.net.last.push('button', second)
    return presses(h).length
  }

  it('fires rotate_right twice when action_step_size differs', async () => {
    expect(
      await pushTwice(
        { action: 'rotate_right', action_step_size: 10 },
        { action: 'rotate_right', action_step_size: 12 },
      ),
    ).toBe(2)
  })

  it('never drops a continuous action, even identical', async () => {
    expect(
      await pushTwice({ action: 'brightness_step_up' }, { action: 'brightness_step_up' }),
    ).toBe(2)
  })

  it('fires the same action from another endpoint', async () => {
    expect(
      await pushTwice(
        { action: 'single', action_endpoint: 1 },
        { action: 'single', action_endpoint: 2 },
      ),
    ).toBe(2)
    expect(
      await pushTwice({ action: 'single', endpoint: 1 }, { action: 'single', endpoint: 2 }),
    ).toBe(2)
  })

  it('still drops an identical single', async () => {
    expect(await pushTwice({ action: 'single' }, { action: 'single' })).toBe(1)
  })
})

describe('ZigbeeDevice network-link', () => {
  const ROUTER = '0x00124b0000000001'
  const COORDINATOR = '0x00124b0000000000'
  const ROUTER_DEVICE_ID = 33
  const GATEWAY_DEVICE_ID = 5

  function heldMap(
    links: readonly {
      sourceIeeeAddr: string
      targetIeeeAddr: string
      linkquality?: number
      relationship: number
    }[],
  ) {
    return {
      readAt: 1,
      map: {
        type: 'raw' as const,
        value: {
          nodes: [
            {
              ieeeAddr: COORDINATOR,
              friendlyName: 'Coordinator',
              type: 'Coordinator',
            },
            { ieeeAddr: ROUTER, friendlyName: 'router', type: 'Router' },
            { ieeeAddr: DOOR, friendlyName: 'door', type: 'EndDevice' },
          ],
          links: [...links],
        },
      },
    }
  }

  async function door(): Promise<Harness> {
    z2mHub.bindDevice(INTEGRATION, ROUTER, ROUTER_DEVICE_ID)
    z2mHub.bindDevice(INTEGRATION, COORDINATOR, GATEWAY_DEVICE_ID)
    // The hub is a singleton: start every test from a map that names no parent.
    z2mHub.holdMap(INTEGRATION, heldMap([]))
    return setup(DeviceType.Sensor, DOOR, 'door', contactSensorExposes)
  }

  it('carries type, lqi, signal from the device linkquality and names the parent router DEVICE', async () => {
    const h = await door()
    z2mHub.holdMap(
      INTEGRATION,
      heldMap([
        {
          sourceIeeeAddr: DOOR,
          targetIeeeAddr: ROUTER,
          linkquality: 200,
          relationship: 1,
        },
        {
          sourceIeeeAddr: DOOR,
          targetIeeeAddr: COORDINATOR,
          linkquality: 90,
          relationship: 2,
        },
      ]),
    )
    h.net.last.push('door', { linkquality: 153, contact: true })
    expect(h.slice('network-link')).toMatchObject({
      type: 'zigbee',
      lqi: 153,
      signal: 60,
      parentDeviceId: ROUTER_DEVICE_ID,
    })
  })

  it('a node under the coordinator names the Gateway device', async () => {
    const h = await door()
    z2mHub.holdMap(
      INTEGRATION,
      heldMap([
        {
          sourceIeeeAddr: COORDINATOR,
          targetIeeeAddr: DOOR,
          linkquality: 120,
          relationship: 0,
        },
      ]),
    )
    expect(h.slice('network-link')).toMatchObject({
      parentDeviceId: GATEWAY_DEVICE_ID,
    })
  })

  it('a parent link with no reported quality never outranks a measured one, whatever the order', async () => {
    const h = await door()
    z2mHub.holdMap(
      INTEGRATION,
      heldMap([
        { sourceIeeeAddr: DOOR, targetIeeeAddr: COORDINATOR, relationship: 1 },
        {
          sourceIeeeAddr: DOOR,
          targetIeeeAddr: ROUTER,
          linkquality: 0,
          relationship: 1,
        },
      ]),
    )
    expect(h.slice('network-link')).toMatchObject({
      parentDeviceId: ROUTER_DEVICE_ID,
    })
    z2mHub.holdMap(
      INTEGRATION,
      heldMap([
        {
          sourceIeeeAddr: DOOR,
          targetIeeeAddr: ROUTER,
          linkquality: 0,
          relationship: 1,
        },
        { sourceIeeeAddr: DOOR, targetIeeeAddr: COORDINATOR, relationship: 1 },
      ]),
    )
    expect(h.slice('network-link')).toMatchObject({
      parentDeviceId: ROUTER_DEVICE_ID,
    })
  })

  it('a map that names no parent leaves it unknown (null, never 0) and lqi stays null until reported', async () => {
    const h = await door()
    expect(h.slice('network-link')).toMatchObject({
      type: 'zigbee',
      lqi: null,
      signal: null,
      parentDeviceId: null,
    })
  })
})

describe('ZigbeeDevice remote rename', () => {
  const persistedNames = (h: Harness): string => JSON.stringify(h.persist.mock.calls)

  it('renames on the first table after a boot when the stored friendly name is the old one', async () => {
    const h = await setup(
      DeviceType.Sensor,
      '0x1',
      'door_garden',
      contactSensorExposes,
      null,
      undefined,
      {
        storedFriendlyName: 'door_front',
        meta: { name: 'door_front', userNamed: false },
      },
    )
    await vi.waitFor(() =>
      expect(h.setName).toHaveBeenCalledWith({
        deviceId: 9,
        name: 'door_garden',
        stampUserNamed: false,
      }),
    )
    await vi.waitFor(() => expect(persistedNames(h)).toContain('door_garden'))
  })

  it('keeps a name the operator set in Dominevo, and stores the new base', async () => {
    const h = await setup(
      DeviceType.Sensor,
      '0x1',
      'door_garden',
      contactSensorExposes,
      null,
      undefined,
      {
        storedFriendlyName: 'door_front',
        meta: { name: 'Front door', userNamed: true },
      },
    )
    await vi.waitFor(() => expect(persistedNames(h)).toContain('door_garden'))
    expect(h.setName).not.toHaveBeenCalled()
  })

  it('does nothing while the stored friendly name still matches', async () => {
    const h = await setup(
      DeviceType.Sensor,
      '0x1',
      'door_front',
      contactSensorExposes,
      null,
      undefined,
      {
        storedFriendlyName: 'door_front',
        meta: { name: 'door_front', userNamed: false },
      },
    )
    await h.device.onActivate()
    expect(h.setName).not.toHaveBeenCalled()
  })

  it('a legacy row with no stored name renames only a placeholder name, and backfills the base', async () => {
    const h = await setup(
      DeviceType.Sensor,
      '0x1',
      'door_garden',
      contactSensorExposes,
      null,
      undefined,
      { meta: { name: 'provider-zigbee-z2m:z2m-1:0x1' } },
    )
    await vi.waitFor(() => expect(h.setName).toHaveBeenCalledTimes(1))
    await vi.waitFor(() => expect(persistedNames(h)).toContain('door_garden'))
  })
})

function seenOf(h: Harness): number | undefined {
  const slice = h.slice('device-status')
  if (typeof slice !== 'object' || slice === null || !('lastSeenAt' in slice)) return undefined
  return typeof slice.lastSeenAt === 'number' ? slice.lastSeenAt : undefined
}

describe('ZigbeeDevice last seen (planning#1040)', () => {
  it('takes the ISO last_seen the server published', async () => {
    const h = await setup(DeviceType.Sensor, '0x1', 'weather', weatherSensorExposes)
    h.net.last.push('weather', { temperature: 20, last_seen: '2026-12-01T10:00:00.000Z' }) // even a replay
    expect(seenOf(h)).toBe(Date.parse('2026-12-01T10:00:00.000Z'))
  })

  it('takes an epoch last_seen', async () => {
    const h = await setup(DeviceType.Sensor, '0x1', 'weather', weatherSensorExposes)
    h.net.last.push('weather', { temperature: 20, last_seen: 1_764_583_200_000 })
    expect(seenOf(h)).toBe(1_764_583_200_000)
  })

  it('falls back to the time the message arrived when the server publishes no last_seen', async () => {
    const h = await setup(DeviceType.Sensor, '0x1', 'weather', weatherSensorExposes)
    h.net.last.push('weather', { temperature: 19 }) // the replay after connect
    const before = Date.now()
    h.net.last.push('weather', { temperature: 20 })
    expect(seenOf(h)).toBeGreaterThanOrEqual(before)
  })

  it('never stamps now for the state the server replays on connect (a dead device is not seen)', async () => {
    const h = await setup(DeviceType.Sensor, '0x1', 'weather', weatherSensorExposes)
    h.net.last.push('weather', { temperature: 20 }) // the replay
    expect(seenOf(h)).toBeUndefined()
  })

  it('stays unknown, never 0, when last_seen is "disable" and no message arrived', async () => {
    const h = await setup(DeviceType.Sensor, '0x1', 'weather', weatherSensorExposes)
    expect(seenOf(h)).toBeUndefined()
  })
})
