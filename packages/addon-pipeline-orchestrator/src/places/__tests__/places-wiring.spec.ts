import {
  type IEventBus,
  type IScopedLogger,
  type LocationStatus,
  type SystemEvent,
  EventCategory,
  locationFix,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { makeFakeRecords } from '../../__tests__/fake-records.js'
import { orchestratorRecordKinds } from '../../record-kinds.js'
import { PLACES_RECONCILE_MS, type PlacesWiringDeps, startPlaces } from '../places-wiring.js'

const METERS_PER_DEGREE_LAT = 111_195

function silentLogger(): IScopedLogger {
  const noop = (): void => {}
  const logger: IScopedLogger = {
    info: noop,
    warn: noop,
    error: noop,
    debug: noop,
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

interface FakeBus {
  readonly bus: IEventBus
  readonly handlers: Set<(event: SystemEvent) => void>
  readonly emitted: SystemEvent[]
  deliver(event: SystemEvent): void
}

function makeBus(): FakeBus {
  const handlers = new Set<(event: SystemEvent) => void>()
  const emitted: SystemEvent[] = []
  const bus: IEventBus = {
    emit: (event: SystemEvent) => {
      emitted.push(event)
    },
    subscribe: (_filter: unknown, handler: (event: SystemEvent) => void) => {
      handlers.add(handler)
      return () => {
        handlers.delete(handler)
      }
    },
    getRecent: () => [],
  }
  return {
    bus,
    handlers,
    emitted,
    deliver: (event) => {
      for (const handler of [...handlers]) handler(event)
    },
  }
}

function locationEvent(deviceId: number, northM: number, at: number): SystemEvent {
  const slice: LocationStatus = locationFix({
    latitude: 45 + northM / METERS_PER_DEGREE_LAT,
    longitude: 9,
    accuracy: 5,
    fixAt: at,
    now: at,
  })
  return stateEvent(deviceId, { deviceId, capName: 'location', slice })
}

function stateEvent(deviceId: number, data: Record<string, unknown>): SystemEvent {
  return {
    id: `evt-${deviceId}`,
    timestamp: new Date(),
    source: { type: 'device', id: String(deviceId), deviceId },
    category: EventCategory.DeviceStateChanged,
    data,
  }
}

async function flush(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve))
}

async function makeWiring(bus: FakeBus, over: Partial<PlacesWiringDeps> = {}) {
  const fake = makeFakeRecords()
  await fake.records.declare(orchestratorRecordKinds)
  const wiring = startPlaces({
    records: fake.records,
    logger: silentLogger(),
    eventBus: bus.bus,
    isPersonalDevice: async () => false,
    writePresenceSlice: async () => {},
    readLocationSlice: async () => null,
    ...over,
  })
  return wiring
}

describe('startPlaces', () => {
  it('a location DeviceStateChanged reaches the engine; stop removes the handler', async () => {
    const bus = makeBus()
    const wiring = await makeWiring(bus)
    await wiring.provider.upsert({ name: 'Home', latitude: 45, longitude: 9 })
    expect(bus.handlers.size).toBe(1)

    bus.deliver(locationEvent(7, 5000, 1000))
    await flush()
    bus.deliver(locationEvent(7, 10, 2000))
    await flush()
    expect(await wiring.provider.getMembership({ deviceId: '7' })).toMatchObject({
      lastFixAt: 2000,
      presence: 'Home',
    })
    expect(bus.emitted.length).toBe(1)

    wiring.stop()
    expect(bus.handlers.size).toBe(0)
    bus.deliver(locationEvent(7, 5000, 3000))
    await flush()
    expect((await wiring.provider.getMembership({ deviceId: '7' })).lastFixAt).toBe(2000)
  })

  it('ignores the state change of another capability', async () => {
    const bus = makeBus()
    const wiring = await makeWiring(bus)
    bus.deliver(stateEvent(7, { deviceId: 7, capName: 'battery', slice: {} }))
    await flush()
    expect((await wiring.provider.getMembership({ deviceId: '7' })).lastFixAt).toBeNull()
    wiring.stop()
  })

  it('an emptied phone writes presence unknown with no place in it, also when the event was lost', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    try {
      const bus = makeBus()
      const written: Readonly<Record<string, unknown>>[] = []
      const slices: { location: Readonly<Record<string, unknown>> | null } = { location: null }
      const wiring = await makeWiring(bus, {
        isPersonalDevice: async () => true,
        writePresenceSlice: async (_deviceId, slice) => {
          written.push(slice)
        },
        readLocationSlice: async () => slices.location,
      })
      await wiring.provider.upsert({ name: 'Home', latitude: 45, longitude: 9 })
      bus.deliver(locationEvent(7, 10, 2000))
      await flush()
      expect(written.at(-1)).toMatchObject({ state: 'Home', location: 'Home' })
      // The phone forgot its position; its state change never arrived here.
      slices.location = { ...locationFix({ now: 3000 }), lastFetchedAt: 3000 }
      vi.advanceTimersByTime(PLACES_RECONCILE_MS)
      await flush()
      expect(written.at(-1)).toMatchObject({ state: 'unknown', location: null, gps: null })
      wiring.stop()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})
