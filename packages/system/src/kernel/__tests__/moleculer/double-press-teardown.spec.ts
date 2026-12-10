/**
 * Removing a device ends its double-press gate (D1150): a press the gate still
 * holds is dropped and logged with the device tag, never emitted for a device
 * that is gone, and the slice subscription is released.
 *
 * Neutralisation: remove the `dispose()` loop in `teardownLocal` and the held
 * press is emitted after the removal (the spec goes red).
 */
import {
  EventCategory,
  createEvent,
  eventEmitterCapability,
  type AddonApi,
  type DeviceConstructor,
  type DeviceContext,
  type EventFire,
  type IDevice,
  type IEventBus,
  type IScopedLogger,
  type SystemEvent,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CapabilityRegistry } from '../../capability-registry.js'
import { DeviceRegistry } from '../../device-registry.js'
import { createBrokerDeviceManagerApi } from '../../moleculer/device-cap-proxy.js'

interface World {
  readonly api: AddonApi
  readonly logger: IScopedLogger
  readonly built: DeviceContext[]
  readonly Ctor: DeviceConstructor<IDevice>
}

function makeLogger(): IScopedLogger {
  const l: IScopedLogger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: vi.fn(() => l),
    withTags: vi.fn(() => l),
  }
  return l
}

function world(): World {
  const failLoad = { current: false }
  const config = new Map<number, Record<string, unknown>>()
  const answer = async (method: string, input: unknown): Promise<unknown> => {
    const deviceId =
      typeof input === 'object' && input !== null && 'deviceId' in input
        ? Number(input.deviceId)
        : 0
    if (method === 'allocateDeviceId') return { id: 101 }
    if (method === 'loadRuntimeState') {
      if (failLoad.current) throw new Error('hub unreachable')
      return { doorbell: { pressCountSinceStart: 7 } }
    }
    if (method === 'loadConfig') return config.get(deviceId) ?? {}
    if (method === 'persistConfig' && typeof input === 'object' && input !== null) {
      const data = 'data' in input ? input.data : {}
      if (typeof data === 'object' && data !== null) config.set(deviceId, { ...data })
    }
    return undefined
  }
  // Documented type boundary: a recording double at the generated AddonApi seam.
  const api = {
    deviceManager: new Proxy(
      {},
      {
        get: (_t, method) => {
          if (typeof method !== 'string') return undefined
          const fn = vi.fn((input: unknown) => answer(method, input))
          return { mutate: fn, query: fn }
        },
      },
    ),
  } as unknown as AddonApi
  const built: DeviceContext[] = []
  class Device {
    readonly id: number
    readonly stableId: string
    readonly name: string
    readonly type = 'camera'
    readonly features: readonly string[] = []
    readonly online = true
    readonly parentDeviceId = null
    readonly config = {
      values: {},
      get: () => undefined,
      set: async () => {},
      setAll: async () => {},
    }
    constructor(ctx: DeviceContext) {
      built.push(ctx)
      this.id = ctx.id
      this.stableId = ctx.stableId
      this.name = ctx.stableId
    }
    async removeDevice(): Promise<void> {}
    getSettingsUISchema() {
      return { sections: [] }
    }
    async applySettingsPatch(): Promise<void> {}
  }
  // Documented type boundary: a structural device double narrowed to the constructor type.
  const Ctor = Device as unknown as DeviceConstructor<IDevice>
  return { api, logger: makeLogger(), built, Ctor }
}

const DEVICE_ID = 101

function pressEvent(seq: number): SystemEvent {
  const fire: EventFire = {
    deviceId: DEVICE_ID,
    eventType: 'press_short',
    sourceId: '1',
    data: {},
    timestamp: seq,
    seq,
  }
  return createEvent(
    EventCategory.EventEmitted,
    { type: 'device', id: 'cam-101', deviceId: DEVICE_ID, addonId: 'provider-test' },
    fire,
  )
}

describe('removing a device ends its double-press gate (D1150)', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('a held press is dropped and logged, never emitted after the removal', async () => {
    const w = world()
    const all: SystemEvent[] = []
    const emitted = {
      get length(): number {
        return all.filter((e) => e.category === EventCategory.EventEmitted).length
      },
    }
    const eventBus: IEventBus = {
      emit: (event: SystemEvent) => {
        all.push(event)
      },
      subscribe: () => () => {},
      getRecent: () => [],
    }
    const api = createBrokerDeviceManagerApi({
      api: w.api,
      addonId: 'provider-test',
      nodeId: 'hub',
      logger: w.logger,
      eventBus,
      registry: new DeviceRegistry(),
      capabilityRegistry: new CapabilityRegistry(makeLogger()),
      deviceSettings: {
        readDeviceStore: async () => ({ doublePressEnabled: true, doublePressWindowMs: 400 }),
        writeDeviceStore: async () => {},
      },
    })
    await api.create('cam-101', w.Ctor, {})
    const ctx = w.built[0]
    if (ctx === undefined) throw new Error('the device was not built')
    ctx.registerNativeCap(eventEmitterCapability, {
      getStatus: async () => ({
        eventTypes: ['press_short'],
        vocabulary: [],
        lastEvent: null,
        eventCountSinceStart: 0,
      }),
    })
    await vi.advanceTimersByTimeAsync(0)

    ctx.eventBus.emit(pressEvent(1))
    expect(emitted).toHaveLength(0)

    await api.decommission(DEVICE_ID)
    await vi.advanceTimersByTimeAsync(1000)

    expect(emitted).toHaveLength(0)
    expect(w.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('held press dropped'),
      expect.objectContaining({ tags: { deviceId: DEVICE_ID } }),
    )
  })
})
