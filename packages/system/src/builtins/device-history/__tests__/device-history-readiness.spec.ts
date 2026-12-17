/**
 * device-history is `ready` when its STORE is open, not when its provider is
 * registered.
 *
 * `.50`, 1.2.607, every boot: the provider registered at `onInitialize`, the
 * base class emitted `ready` at once (and again from `postBrokerStart`), and
 * every producer that declares on `ready` — metrics-native, pipeline-analytics
 * — got "device-history is starting — the history store is not open yet",
 * because the store only opens in `onHubReachable`.
 */
import {
  createRecordsAccess,
  EventCategory,
  type AddonContext,
  type SystemEvent,
} from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeRecordsWorld } from '../../sqlite-storage/__tests__/support/records-world.js'
import { DeviceHistoryAddon } from '../device-history.addon.js'
import { openRealDoor, type RealDoor, silentLogger } from './support/real-door.js'

interface ReadinessView {
  readonly capName: string
  readonly state: string
  readonly scope: { readonly type: string; readonly nodeId?: string }
}

function isReadinessView(value: unknown): value is ReadinessView {
  return (
    typeof value === 'object' &&
    value !== null &&
    'capName' in value &&
    'state' in value &&
    'scope' in value
  )
}

function readiness(events: readonly SystemEvent[], capName: string): string[] {
  return events
    .filter((e) => e.category === 'system.ready-state')
    .flatMap((e): ReadinessView[] => {
      const data: unknown = e.data
      return isReadinessView(data) ? [data] : []
    })
    .filter((d) => d.capName === capName && d.scope.type === 'node' && d.scope.nodeId === 'hub')
    .map((d) => d.state)
}

let rd: RealDoor | null = null
afterEach(async () => {
  await rd?.close()
  rd = null
})

type BusHandler = (event: SystemEvent) => void

async function fakeContext(
  door: RealDoor['door'],
  events: SystemEvent[],
  handlers: Map<string, BusHandler> = new Map(),
  devices: readonly { readonly id: number; readonly type: string }[] = [],
): Promise<AddonContext> {
  const world = makeRecordsWorld()
  await world.provider.init()
  const records = createRecordsAccess({
    owner: 'device-history',
    transport: world.transportFor('device-history'),
    secrets: null,
  })
  const ctx = {
    records,
    id: 'device-history',
    logger: silentLogger(),
    kernel: { localNodeId: 'hub/device-history' },
    eventBus: {
      emit: (event: SystemEvent) => {
        events.push(event)
      },
      subscribe: (filter: { readonly category: string }, handler: BusHandler) => {
        handlers.set(filter.category, handler)
        return () => handlers.delete(filter.category)
      },
    },
    settings: { readAddonStore: async () => ({}) },
    addDisposer: () => undefined,
    api: {
      settingsStore: door,
      deviceManager: {
        listAll: { query: async () => devices },
        getDevice: { query: async () => null },
        listDeletedSince: { query: async () => ({ deleted: [], cursor: 0 }) },
      },
      deviceState: {
        getAllSnapshots: { query: async () => ({}) },
        getCapSlice: { query: async () => null },
      },
    },
  }
  // Documented test-only type boundary: a narrowed AddonContext carrying only
  // what device-history's boot reaches for.
  return ctx as unknown as AddonContext
}

describe('device-history readiness', () => {
  it('emits ready only once the store is open, and declareSeries then answers', async () => {
    rd = await openRealDoor()
    const events: SystemEvent[] = []
    const addon = new DeviceHistoryAddon()
    const init = await addon.initialize(await fakeContext(rd.door, events))
    addon.postBrokerStart()

    expect(readiness(events, 'device-history')).not.toContain('ready')
    expect(readiness(events, 'device-removal-hook')).not.toContain('ready')
    expect(readiness(events, 'device-runs')).not.toContain('ready')
    expect(readiness(events, 'device-transitions')).not.toContain('ready')

    const providers = init !== undefined && 'providers' in init ? (init.providers ?? []) : []
    const history = providers.find((p) => p.capability.name === 'device-history')?.provider
    const declare = (): Promise<unknown> =>
      Reflect.apply(Reflect.get(history ?? {}, 'declareSeries'), history, [
        {
          name: 'level',
          subjectKind: 'node',
          kind: 'gauge',
          displayName: 'Level',
          ingest: 'points',
          callerAddonId: 'metrics-native',
        },
      ])
    await expect(declare()).rejects.toThrow(/starting/)
    const runs = providers.find((p) => p.capability.name === 'device-runs')?.provider
    const currentRun = (): Promise<unknown> =>
      Reflect.apply(Reflect.get(runs ?? {}, 'getCurrentRun'), runs, [{ deviceId: 7 }])
    await expect(currentRun()).rejects.toThrow(/starting/)
    const transitions = providers.find((p) => p.capability.name === 'device-transitions')?.provider
    const transitionStatus = (): Promise<unknown> =>
      Reflect.apply(Reflect.get(transitions ?? {}, 'getStatus'), transitions, [])
    await expect(transitionStatus()).rejects.toThrow(/starting/)

    await addon.onHubReachable()
    expect(readiness(events, 'device-history')).toEqual(['starting', 'ready'])
    expect(readiness(events, 'device-removal-hook')).toEqual(['starting', 'ready'])
    expect(readiness(events, 'device-runs')).toEqual(['starting', 'ready'])
    expect(readiness(events, 'device-transitions')).toEqual(['starting', 'ready'])
    await expect(transitionStatus()).resolves.toMatchObject({ rows: 0 })
    await expect(currentRun()).resolves.toBeNull()
    await expect(declare()).resolves.toEqual({ key: 'addon:metrics-native/level' })

    await addon.shutdown()
    expect(readiness(events, 'device-history').at(-1)).toBe('down')
  })

  it('records a fired event from the bus, reads it back as a device row and deletes it with the device', async () => {
    rd = await openRealDoor()
    const handlers = new Map<string, BusHandler>()
    const addon = new DeviceHistoryAddon()
    const init = await addon.initialize(await fakeContext(rd.door, [], handlers))
    await addon.onHubReachable()
    const providers = init !== undefined && 'providers' in init ? (init.providers ?? []) : []
    const call = (capName: string, method: string, input: unknown): Promise<unknown> => {
      const provider = providers.find((p) => p.capability.name === capName)?.provider
      return Reflect.apply(Reflect.get(provider ?? {}, method), provider, [input])
    }
    const at = Date.now() - 60_000
    handlers.get(EventCategory.EventEmitted)?.({
      id: 'e1',
      timestamp: new Date(at),
      source: { type: 'device', id: 7 },
      category: EventCategory.EventEmitted,
      data: { deviceId: 7, eventType: 'single', data: null, timestamp: at, seq: 1 },
    })
    await vi.waitFor(async () => {
      expect(
        await call('device-transitions', 'listTransitions', { deviceId: 7, limit: 10 }),
      ).toEqual({
        transitions: [
          expect.objectContaining({
            capName: 'event-emitter',
            to: 'single',
            at,
            fire: { eventType: 'single', lastAt: at, count: 1 },
          }),
        ],
        nextCursor: null,
      })
    })
    expect(
      await call('device-removal-hook', 'onDeviceRemoved', { deviceId: 7, deletedAt: Date.now() }),
    ).toEqual({
      counts: {
        series: 0,
        deviceRuns: 0,
        deviceTransitions: 0,
        deviceEventFires: 1,
        deviceLockOperations: 0,
      },
    })
    await addon.shutdown()
    expect(handlers.has(EventCategory.EventEmitted)).toBe(false)
  })

  it('serves recordCapSamples through the provider: a trail is accepted, an unknown cap refused', async () => {
    rd = await openRealDoor()
    const addon = new DeviceHistoryAddon()
    const init = await addon.initialize(
      await fakeContext(rd.door, [], new Map(), [{ id: 7, type: 'sensor' }]),
    )
    await addon.onHubReachable()
    const providers = init !== undefined && 'providers' in init ? (init.providers ?? []) : []
    const history = providers.find((p) => p.capability.name === 'device-history')?.provider
    const call = (input: unknown): Promise<unknown> =>
      Reflect.apply(Reflect.get(history ?? {}, 'recordCapSamples'), history, [input])
    const at = Date.now() - 60_000
    await expect(
      call({
        deviceId: 7,
        capName: 'location',
        samples: [
          { at, slice: { latitude: 45, longitude: 9, speed: null } },
          { at: at + 1_000, slice: { latitude: 45.1, longitude: 9, speed: null } },
        ],
      }),
    ).resolves.toEqual({ accepted: 2, refused: [] })
    await expect(
      call({ deviceId: 7, capName: 'no-such-cap', samples: [{ at, slice: {} }] }),
    ).resolves.toMatchObject({ accepted: 0, refused: [{ reason: 'unknown-cap' }] })
    await addon.shutdown()
  })
})
