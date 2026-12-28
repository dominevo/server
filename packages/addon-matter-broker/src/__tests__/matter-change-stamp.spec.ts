/**
 * WHEN a level cap changed, through the real decode path: node report -> gateway -> device slice.
 * A value read again at a restart or a reconnection keeps its change time; one whose change
 * nobody saw has none (`1`); only a change the node pushed is stamped with the clock.
 */
import { DeviceType, type IScopedLogger } from '@dominevo/types'
import { Lifetime, RetrySchedule, Seconds } from '@matter/general'
import { SustainedSubscription } from '@matter/protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MatterAttributeId } from '../matter-attr-decode.js'
import { MatterClusterId } from '../matter-cluster-mapping.js'
import type { MatterAttributeReport, MatterEventReport } from '../matter-controller.js'
import { MatterJsController } from '../matter-controller-impl.js'
import { DoorLockEventId } from '../matter-event-decode.js'
import { matterNodes } from '../matter-gateway.js'
import { refreshPeer, subscribableFromPeer } from '../matter-peer-subscribe.js'
import { activeEndpoint, type DeviceFixture } from './matter-device-fixture.js'

const HOURS_AGO = 1_700_000_000_000
const NOW = HOURS_AGO + 6 * 3_600_000
const LATER = NOW + 60_000
const UNKNOWN = 1

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => {
  matterNodes.clear()
  vi.useRealTimers()
})

type Origin = 'read' | undefined

function report(clusterId: number, attributeId: number, value: unknown, origin?: Origin): void {
  matterNodes.recordAttribute('b1', {
    nodeId: '1',
    endpointId: 1,
    clusterId,
    attributeId,
    value,
    ...(origin !== undefined ? { origin } : {}),
  })
}

async function statusOf(fx: DeviceFixture, cap: string): Promise<Record<string, unknown>> {
  const fn: unknown = Reflect.get(fx.providers.get(cap) ?? {}, 'getStatus')
  if (typeof fn !== 'function') throw new Error(`no ${cap}`)
  return Object(await fn({}))
}

const LOCK = MatterClusterId.DoorLock
const LOCK_STATE = MatterAttributeId.LockState

interface LevelCase {
  readonly cap: string
  readonly deviceTypeIds?: readonly number[]
  readonly clusterId: number
  readonly attributeId: number
  /** Raw value of the active level, and the slice it decodes to. */
  readonly raw: unknown
  readonly slice: Readonly<Record<string, unknown>>
  readonly otherRaw: unknown
  readonly stamp?: string
}

const CASES: readonly LevelCase[] = [
  {
    cap: 'lock-control',
    clusterId: LOCK,
    attributeId: LOCK_STATE,
    raw: 2,
    slice: { state: 'unlocked' },
    otherRaw: 1,
  },
  {
    cap: 'contact',
    clusterId: MatterClusterId.BooleanState,
    attributeId: MatterAttributeId.StateValue,
    raw: false,
    slice: { entryOpen: true },
    otherRaw: true,
  },
  {
    cap: 'flood',
    deviceTypeIds: [0x0043],
    clusterId: MatterClusterId.BooleanState,
    attributeId: MatterAttributeId.StateValue,
    raw: true,
    slice: { flooded: true },
    otherRaw: false,
  },
  {
    cap: 'smoke',
    clusterId: MatterClusterId.SmokeCoAlarm,
    attributeId: MatterAttributeId.SmokeState,
    raw: 2,
    slice: { detected: true },
    otherRaw: 0,
  },
  {
    cap: 'carbon-monoxide',
    clusterId: MatterClusterId.SmokeCoAlarm,
    attributeId: MatterAttributeId.CoState,
    raw: 1,
    slice: { detected: true },
    otherRaw: 0,
  },
  {
    cap: 'valve',
    clusterId: MatterClusterId.ValveConfigurationAndControl,
    attributeId: MatterAttributeId.ValveCurrentState,
    raw: 1,
    slice: { state: 'open', position: null },
    otherRaw: 0,
  },
  {
    cap: 'switch',
    clusterId: MatterClusterId.OnOff,
    attributeId: MatterAttributeId.OnOff,
    raw: true,
    slice: { on: true },
    otherRaw: false,
  },
  {
    cap: 'brightness',
    clusterId: MatterClusterId.LevelControl,
    attributeId: MatterAttributeId.CurrentLevel,
    raw: 254,
    slice: { level: 100 },
    otherRaw: 127,
  },
  {
    cap: 'motion',
    clusterId: MatterClusterId.OccupancySensing,
    attributeId: MatterAttributeId.Occupancy,
    raw: 1,
    slice: { detected: true, autoClearAfterMs: null },
    otherRaw: 0,
    stamp: 'lastDetectedAt',
  },
]

describe.each(CASES)('the change time of $cap', (c) => {
  const stamp = c.stamp ?? 'lastChangedAt'
  const endpoint = (restoredAt?: number): Promise<DeviceFixture> =>
    activeEndpoint({
      type: DeviceType.Switch,
      capabilities: [c.cap],
      ...(c.deviceTypeIds !== undefined ? { deviceTypeIds: c.deviceTypeIds } : {}),
      ...(restoredAt !== undefined
        ? { restored: { [c.cap]: { ...c.slice, [stamp]: restoredAt } } }
        : {}),
    })
  const read = (value: unknown): void => report(c.clusterId, c.attributeId, value, 'read')
  const live = (value: unknown): void => report(c.clusterId, c.attributeId, value)

  it('a value read again at a restart keeps the restored change time', async () => {
    const fx = await endpoint(HOURS_AGO)
    read(c.raw)
    expect(await statusOf(fx, c.cap)).toMatchObject({ ...c.slice, [stamp]: HOURS_AGO })
  })

  it('so does one the gateway had already read before the device existed', async () => {
    read(c.raw)
    vi.setSystemTime(LATER)
    const fx = await endpoint(HOURS_AGO)
    expect(await statusOf(fx, c.cap)).toMatchObject({ ...c.slice, [stamp]: HOURS_AGO })
  })

  it('a value read with nothing restored has an unknown change time, never now', async () => {
    const fx = await endpoint()
    read(c.raw)
    expect(await statusOf(fx, c.cap)).toMatchObject({ ...c.slice, [stamp]: UNKNOWN })
  })

  it('a value that changed while nobody listened is known, with an unknown change time', async () => {
    const fx = await endpoint()
    live(c.otherRaw)
    vi.setSystemTime(LATER)
    read(c.raw)
    expect(await statusOf(fx, c.cap)).toMatchObject({ ...c.slice, [stamp]: UNKNOWN })
  })

  it('a change pushed right after the read is stamped now, and a repeat keeps it', async () => {
    const fx = await endpoint()
    read(c.otherRaw)
    live(c.raw)
    expect(await statusOf(fx, c.cap)).toMatchObject({ ...c.slice, [stamp]: NOW })
    vi.setSystemTime(LATER)
    live(c.raw)
    read(c.raw)
    expect(await statusOf(fx, c.cap)).toMatchObject({ ...c.slice, [stamp]: NOW })
  })
})

describe('a device built after its values reached the gateway', () => {
  const contact = MatterClusterId.BooleanState
  const build = (): Promise<DeviceFixture> =>
    activeEndpoint({ type: DeviceType.Sensor, capabilities: ['contact'] })

  it('has no change time for a value only ever read', async () => {
    report(contact, MatterAttributeId.StateValue, false, 'read')
    vi.setSystemTime(LATER)
    expect(await statusOf(await build(), 'contact')).toEqual({
      entryOpen: true,
      lastChangedAt: UNKNOWN,
    })
  })

  it('has the time of the push, which a later read does not take away', async () => {
    report(contact, MatterAttributeId.StateValue, true, 'read')
    report(contact, MatterAttributeId.StateValue, false)
    vi.setSystemTime(LATER)
    report(contact, MatterAttributeId.StateValue, false, 'read')
    expect(await statusOf(await build(), 'contact')).toEqual({
      entryOpen: true,
      lastChangedAt: NOW,
    })
  })
})

describe('several attributes of one cap: the stamp follows the level', () => {
  it('a bolt that finishes withdrawing does not move the time the lock was unlocked', async () => {
    const fx = await activeEndpoint({ type: DeviceType.Lock, capabilities: ['lock-control'] })
    report(LOCK, LOCK_STATE, 1, 'read')
    report(LOCK, LOCK_STATE, 0)
    vi.setSystemTime(LATER)
    report(LOCK, LOCK_STATE, 2)
    expect(await statusOf(fx, 'lock-control')).toMatchObject({
      state: 'unlocked',
      notFullyLocked: false,
      lastChangedAt: NOW,
    })
  })

  it('a valve position moves no change time, and does not stamp an unread state', async () => {
    const valve = MatterClusterId.ValveConfigurationAndControl
    const fx = await activeEndpoint({ type: DeviceType.Switch, capabilities: ['valve'] })
    report(valve, MatterAttributeId.ValveCurrentLevel, 40)
    expect(await statusOf(fx, 'valve')).toMatchObject({ position: 40, lastChangedAt: 0 })
    report(valve, MatterAttributeId.ValveCurrentState, 1)
    vi.setSystemTime(LATER)
    report(valve, MatterAttributeId.ValveCurrentLevel, 80)
    expect(await statusOf(fx, 'valve')).toMatchObject({
      state: 'open',
      position: 80,
      lastChangedAt: NOW,
    })
  })
})

describe('a jam told by an event', () => {
  const jam = (origin: Origin, timestampMs: number | null): MatterEventReport => ({
    nodeId: '1',
    endpointId: 1,
    clusterId: LOCK,
    eventId: DoorLockEventId.DoorLockAlarm,
    eventNumber: null,
    timestampMs,
    value: { alarmCode: 0 },
    ...(origin !== undefined ? { origin } : {}),
  })

  it.each([
    ['pushed', undefined, null, NOW],
    ['read back, with its own time', 'read', NOW - 5_000, NOW - 5_000],
    ['read back, with no time', 'read', null, UNKNOWN],
  ] as const)('%s', async (_name, origin, timestampMs, expected) => {
    const fx = await activeEndpoint({ type: DeviceType.Lock, capabilities: ['lock-control'] })
    report(LOCK, LOCK_STATE, 1, 'read')
    matterNodes.recordEvent('b1', jam(origin, timestampMs))
    expect(await statusOf(fx, 'lock-control')).toMatchObject({
      state: 'jammed',
      lastChangedAt: expected,
    })
  })
})

const lockValue = (value: number): unknown[] => [
  [
    {
      kind: 'attr-value',
      path: { endpointId: 1, clusterId: LOCK, attributeId: LOCK_STATE },
      value,
      version: 1,
    },
  ],
]

/** The controller of one fabric whose only node is `peer`. */
function controllerOf(peer: Record<string, unknown>): MatterJsController {
  return new MatterJsController(
    {
      brokerId: 'b1',
      dataDir: '/tmp/matter-test',
      openServer: async () => ({
        start: async () => undefined,
        close: async () => undefined,
        useRandomNodeIds: async () => undefined,
        listPeers: () => [{ ...peer, peerAddress: { nodeId: '1' } }],
        commission: async () => null,
      }),
    },
    createSilentLogger(),
  )
}

function createSilentLogger(): IScopedLogger {
  const logger: IScopedLogger = {
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

/** The library's own sustained subscription over a scripted node. */
function scriptedNode(): {
  readonly peer: Record<string, unknown>
  holds: number
  readonly push: (value: number) => Promise<void>
  readonly lose: () => void
  readonly established: () => number
} {
  let current: { updated?: (d: never) => unknown; closed?: () => void } | null = null
  let established = 0
  const node = {
    holds: 2,
    peer: {
      lifecycle: { isOnline: true },
      interaction: {
        subscribe: async (request: SustainedSubscription.Configuration['request']) =>
          new SustainedSubscription({
            lifetime: Lifetime('test'),
            peer: Object({ fabricIndex: 1, nodeId: 1n }),
            request,
            closed: () => undefined,
            retries: new RetrySchedule(Object({ entropy: { randomUint32: 0 } }), {
              initialInterval: Seconds(1),
            }),
            read: () => Object([]),
            probe: async () => true,
            subscribe: async (inner) => {
              current = Object(inner)
              // The priming report: every value the node holds, before the subscription exists.
              await Reflect.apply(Object(inner).updated, inner, [lockValue(node.holds)])
              established += 1
              return Object({ subscriptionId: established, close: () => undefined })
            },
          }),
        read: () => lockValue(node.holds),
      },
    },
    push: async (value: number) => {
      node.holds = value
      await Reflect.apply(Object(current).updated, current, [lockValue(value)])
    },
    lose: () => Object(current).closed(),
    established: () => established,
  }
  return node
}

describe('telling a read from a push at the subscription', () => {
  it('the priming report of every (re)subscription is a read; what follows is pushed', async () => {
    const node = scriptedNode()
    const seen: MatterAttributeReport[] = []
    const handlers = {
      onReport: (r: MatterAttributeReport) => seen.push(r),
      onEvent: () => undefined,
    }
    const subscribable = subscribableFromPeer(node.peer, '1', undefined, true)
    const subscription = await subscribable?.subscribe(handlers)
    await vi.waitFor(() => expect(node.established()).toBe(1))
    await node.push(1)
    node.holds = 2
    node.lose()
    await vi.waitFor(() => expect(node.established()).toBe(2))
    await node.push(1)
    await refreshPeer(node.peer, '1', handlers)
    expect(seen.map((r) => [r.value, r.origin])).toEqual([
      [2, 'read'],
      [1, undefined],
      [2, 'read'],
      [1, undefined],
      [1, 'read'],
    ])
    await subscription?.close()
  })

  it('a restart over a lock already unlocked: the restored time stays, then a real change is now', async () => {
    const fx = await activeEndpoint({
      type: DeviceType.Lock,
      capabilities: ['lock-control'],
      restored: { 'lock-control': { state: 'unlocked', lastChangedAt: HOURS_AGO } },
    })
    const node = scriptedNode()
    const controller = controllerOf(node.peer)
    controller.subscribe((r) => matterNodes.recordAttribute('b1', r))
    await controller.start()
    await vi.waitFor(() => expect(node.established()).toBe(1))
    expect(await statusOf(fx, 'lock-control')).toMatchObject({
      state: 'unlocked',
      lastChangedAt: HOURS_AGO,
    })
    vi.setSystemTime(LATER)
    await node.push(1)
    expect(await statusOf(fx, 'lock-control')).toMatchObject({
      state: 'locked',
      lastChangedAt: LATER,
    })
    await controller.stop()
  })
})

describe('values matter.js kept from before the restart', () => {
  it('are read, not pushed', async () => {
    const seen: MatterAttributeReport[] = []
    const lock = {
      number: 1,
      behaviors: {
        supported: {
          doorLock: class {
            static readonly cluster = { id: LOCK }
          },
        },
      },
      parts: [],
      stateOf: (id: string) => (id === 'descriptor' ? {} : { lockState: 2 }),
      commandsOf: () => ({}),
    }
    const root = { ...lock, number: 0, behaviors: { supported: {} }, parts: [lock] }
    const controller = controllerOf(root)
    controller.subscribe((r) => seen.push(r))
    await controller.start()
    expect(seen.map((r) => [r.attributeId, r.value, r.origin])).toEqual([[LOCK_STATE, 2, 'read']])
    await controller.stop()
  })
})
