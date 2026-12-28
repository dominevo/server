/**
 * WHEN a level cap changed, through the real decode path: node report -> gateway -> device slice.
 * A value read again at a restart or a reconnection keeps its change time; one that differs from
 * the last known level, the restored one included, changed now; one with nothing known before it
 * has no time (`1`). What matter.js kept on disk is not a reading.
 */
import { DeviceType } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MatterAttributeId } from '../matter-attr-decode.js'
import { MatterClusterId } from '../matter-cluster-mapping.js'
import type { MatterAttributeReport, MatterEventReport } from '../matter-controller.js'
import { DoorLockEventId } from '../matter-event-decode.js'
import { matterCommands, matterNodes } from '../matter-gateway.js'
import { refreshPeer, subscribableFromPeer } from '../matter-peer-subscribe.js'
import { activeEndpoint, type DeviceFixture } from './matter-device-fixture.js'
import { controllerOf, scriptedNode } from './matter-scripted-node.js'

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
  matterCommands.clear()
  vi.useRealTimers()
})

type Origin = 'read' | 'cache' | undefined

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

  it('a value that differs from the restored one at the first read changed now', async () => {
    const other = await endpoint()
    read(c.otherRaw)
    const restored = { ...(await statusOf(other, c.cap)), [stamp]: HOURS_AGO }
    matterNodes.clear()
    const fx = await activeEndpoint({
      type: DeviceType.Switch,
      capabilities: [c.cap],
      deviceTypeIds: c.deviceTypeIds ?? [],
      restored: { [c.cap]: restored },
    })
    vi.setSystemTime(LATER)
    read(c.raw)
    expect(await statusOf(fx, c.cap)).toMatchObject({ ...c.slice, [stamp]: LATER })
  })

  it('a value read different from one this process already read changed now; the push after it keeps the time', async () => {
    const fx = await endpoint()
    read(c.otherRaw)
    vi.setSystemTime(LATER)
    read(c.raw)
    expect(await statusOf(fx, c.cap)).toMatchObject({ ...c.slice, [stamp]: LATER })
    vi.setSystemTime(LATER + 1_000)
    live(c.raw)
    expect(await statusOf(fx, c.cap)).toMatchObject({ ...c.slice, [stamp]: LATER })
  })

  it.each([
    'same',
    'other',
  ])('a value kept on disk (%s) is no reading and no base for a change', async (kept) => {
    const fx = await endpoint(HOURS_AGO)
    report(c.clusterId, c.attributeId, kept === 'same' ? c.raw : c.otherRaw, 'cache')
    expect(await statusOf(fx, c.cap)).toMatchObject({ ...c.slice, [stamp]: HOURS_AGO })
    read(c.raw)
    expect(await statusOf(fx, c.cap)).toMatchObject({ ...c.slice, [stamp]: HOURS_AGO })
  })

  it('two restarts, the node silent in the first: the last real level and its time are still the base', async () => {
    const restarted = async (slice: unknown): Promise<DeviceFixture> => {
      matterNodes.clear()
      return activeEndpoint({
        type: DeviceType.Switch,
        capabilities: [c.cap],
        deviceTypeIds: c.deviceTypeIds ?? [],
        restored: { [c.cap]: slice },
      })
    }
    const first = await restarted({ ...c.slice, [stamp]: HOURS_AGO })
    report(c.clusterId, c.attributeId, c.otherRaw, 'cache')
    const left = await statusOf(first, c.cap)
    expect(left).toMatchObject({ ...c.slice, [stamp]: HOURS_AGO })

    const second = await restarted(left)
    vi.setSystemTime(LATER)
    read(c.raw)
    expect(await statusOf(second, c.cap)).toMatchObject({ ...c.slice, [stamp]: HOURS_AGO })

    const third = await restarted(left)
    read(c.otherRaw)
    const changed = await statusOf(third, c.cap)
    expect(changed).not.toMatchObject(c.slice)
    // Motion's stamp is its last rise: a clear leaves it alone.
    expect(changed[stamp]).toBe(stamp === 'lastChangedAt' ? LATER : HOURS_AGO)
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

describe('the levels a node never reports survive a restart too', () => {
  it.each([
    ['cover', { state: 'open', position: 40, tiltPosition: null, lastChangedAt: HOURS_AGO }],
    ['color', { mode: 'rgb', rgb: { r: 9, g: 8, b: 7 }, lastChangedAt: HOURS_AGO }],
  ])('%s', async (cap, slice) => {
    const fx = await activeEndpoint({
      type: DeviceType.Switch,
      capabilities: [cap],
      restored: { [cap]: slice },
    })
    expect(await statusOf(fx, cap)).toEqual(slice)
  })

  it('a placeholder restored from an older run is no level: it is written again', async () => {
    const fx = await activeEndpoint({
      type: DeviceType.Lock,
      capabilities: ['lock-control'],
      restored: { 'lock-control': { state: 'locked', codeRequired: null, lastChangedAt: 0 } },
    })
    expect(await statusOf(fx, 'lock-control')).toMatchObject({
      state: 'unlocked',
      lastChangedAt: 0,
    })
  })

  it('the PIN requirement of a lock is not kept: it is unknown until the node says it', async () => {
    const fx = await activeEndpoint({
      type: DeviceType.Lock,
      capabilities: ['lock-control'],
      restored: {
        'lock-control': { state: 'locked', codeRequired: true, lastChangedAt: HOURS_AGO },
      },
    })
    expect(await statusOf(fx, 'lock-control')).toEqual({
      state: 'locked',
      codeRequired: null,
      lastChangedAt: HOURS_AGO,
    })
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
  const jam = (origin: 'read' | undefined, timestampMs: number | null): MatterEventReport => ({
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
  ] as const)('%s, before the first reading', async (_name, origin, timestampMs, expected) => {
    const fx = await activeEndpoint({ type: DeviceType.Lock, capabilities: ['lock-control'] })
    report(LOCK, LOCK_STATE, 1, 'cache')
    matterNodes.recordEvent('b1', jam(origin, timestampMs))
    expect(await statusOf(fx, 'lock-control')).toMatchObject({
      state: 'jammed',
      lastChangedAt: expected,
    })
  })
})

describe('a jam replayed before the first reading leaves the restored state to compare with', () => {
  const jammedOver = async (state: string): Promise<DeviceFixture> => {
    const fx = await activeEndpoint({
      type: DeviceType.Lock,
      capabilities: ['lock-control'],
      restored: { 'lock-control': { state, lastChangedAt: HOURS_AGO } },
    })
    matterNodes.recordEvent('b1', {
      nodeId: '1',
      endpointId: 1,
      clusterId: LOCK,
      eventId: DoorLockEventId.DoorLockAlarm,
      eventNumber: null,
      timestampMs: NOW - 5_000,
      value: { alarmCode: 0 },
      origin: 'read',
    })
    vi.setSystemTime(LATER)
    return fx
  }

  it.each([
    ['an old jam, the lock locked as restored', 'locked', 1, 'locked', HOURS_AGO],
    ['an old jam, the lock opened since', 'locked', 2, 'unlocked', LATER],
    ['still jammed (the bolt half way)', 'locked', 0, 'jammed', LATER],
    ['jammed before the restart too', 'jammed', 0, 'jammed', HOURS_AGO],
  ])('%s', async (_name, restored, lockState, state, at) => {
    const fx = await jammedOver(restored)
    report(LOCK, LOCK_STATE, lockState, 'read')
    expect(await statusOf(fx, 'lock-control')).toMatchObject({ state, lastChangedAt: at })
  })
})

describe('a command sent before the first reading', () => {
  const commanded = async (): Promise<DeviceFixture> => {
    const fx = await activeEndpoint({ type: DeviceType.Lock, capabilities: ['lock-control'] })
    matterCommands.setDispatcher(async () => undefined)
    const unlock: unknown = Reflect.get(fx.providers.get('lock-control') ?? {}, 'unlock')
    if (typeof unlock !== 'function') throw new Error('no unlock')
    await unlock({})
    return fx
  }

  it.each([
    [2, 'unlocked'],
    [1, 'locked'],
  ])('the reading that follows (%s) is a change now, never an unknown time', async (raw, state) => {
    const fx = await commanded()
    vi.setSystemTime(LATER)
    report(LOCK, LOCK_STATE, raw, 'read')
    expect(await statusOf(fx, 'lock-control')).toMatchObject({ state, lastChangedAt: LATER })
  })
})

it('a node that left the fabric leaves no value behind; one not listed yet keeps its own', () => {
  const node = (nodeId: string) => ({ nodeId, label: nodeId, online: true, endpoints: [] })
  matterNodes.setNodes('b1', [node('1')])
  report(LOCK, LOCK_STATE, 1, 'read')
  matterNodes.recordAttribute('b1', {
    nodeId: '2',
    endpointId: 1,
    clusterId: LOCK,
    attributeId: LOCK_STATE,
    value: 1,
  })
  matterNodes.setNodes('b1', [])
  expect(matterNodes.cachedAttributesOf('b1', '1')).toEqual([])
  expect(matterNodes.cachedAttributesOf('b1', '2')).toHaveLength(1)
})

it('a jam read back after a lost link, on a lock already read, happened now', async () => {
  const fx = await activeEndpoint({ type: DeviceType.Lock, capabilities: ['lock-control'] })
  report(LOCK, LOCK_STATE, 1, 'read')
  matterNodes.recordEvent('b1', {
    nodeId: '1',
    endpointId: 1,
    clusterId: LOCK,
    eventId: DoorLockEventId.DoorLockAlarm,
    eventNumber: null,
    timestampMs: null,
    value: { alarmCode: 0 },
    origin: 'read',
  })
  expect(await statusOf(fx, 'lock-control')).toMatchObject({ state: 'jammed', lastChangedAt: NOW })
})

describe('telling a read from a push at the subscription', () => {
  it('the priming report of every (re)subscription is a read; what follows is pushed', async () => {
    const node = scriptedNode<number>(2)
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
    node.holds = 2
    await refreshPeer(node.peer, '1', handlers)
    expect(seen.map((r) => [r.value, r.origin])).toEqual([
      [2, 'read'],
      [1, undefined],
      [2, 'read'],
      [1, undefined],
      [2, 'read'],
    ])
    await subscription?.close()
  })

  it('a restart over a lock already unlocked: the restored time stays, then a real change is now', async () => {
    const fx = await activeEndpoint({
      type: DeviceType.Lock,
      capabilities: ['lock-control'],
      restored: { 'lock-control': { state: 'unlocked', lastChangedAt: HOURS_AGO } },
    })
    const node = scriptedNode<number>(2)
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

describe('a lock on its controller, over restarts and lost links', () => {
  /** A device and its fabric. `kept` is what matter.js has on disk, `holds` what the lock is at. */
  async function running(input: {
    readonly holds: number
    readonly kept?: number
    readonly restored?: string
    readonly breaks?: 'after-refusal'
  }) {
    const fx = await activeEndpoint({
      type: DeviceType.Lock,
      capabilities: ['lock-control'],
      ...(input.restored !== undefined
        ? {
            restored: {
              'lock-control': { state: input.restored, lastChangedAt: HOURS_AGO },
            },
          }
        : {}),
    })
    const node = scriptedNode<number>(input.holds, input.kept)
    node.breaks = input.breaks === undefined ? [] : [input.breaks]
    const controller = controllerOf(node.peer)
    controller.subscribe((r) => matterNodes.recordAttribute('b1', r))
    await controller.start()
    await vi.waitFor(() => expect(node.established()).toBe(1))
    const at = async (): Promise<unknown[]> => {
      const status = await statusOf(fx, 'lock-control')
      return [status['state'], status['lastChangedAt']]
    }
    const reconnect = async (): Promise<void> => {
      const before = node.established()
      node.lose()
      await vi.waitFor(() => expect(node.established()).toBe(before + 1))
    }
    return { node, controller, at, reconnect }
  }

  /** `vi.waitFor` moves the clock a little while it polls: what was seen after LATER is LATER. */
  const about =
    (moment: number) =>
    ([state, at]: unknown[]): unknown[] => [
      state,
      typeof at === 'number' && at >= moment && at < moment + 5_000 ? moment : at,
    ]
  const sinceLater = about(LATER)
  const sinceNow = about(NOW)

  it.each([
    ['the lock resends it', undefined],
    ['the lock leaves it out as unchanged since the kept one', 2],
  ])('an open lock after a restart keeps its time (%s)', async (_name, kept) => {
    const { controller, at } = await running({
      holds: 2,
      restored: 'unlocked',
      ...(kept !== undefined ? { kept } : {}),
    })
    await vi.waitFor(async () => expect(await at()).toEqual(['unlocked', HOURS_AGO]))
    await controller.stop()
  })

  it('a kept value that is no longer true is no base: the real one is compared with the restored', async () => {
    const { controller, at } = await running({ holds: 2, kept: 1, restored: 'locked' })
    await vi.waitFor(async () => expect(sinceNow(await at())).toEqual(['unlocked', NOW]))
    await controller.stop()
  })

  it('a kept value with nothing restored is no base either: the real one has no time', async () => {
    const { controller, at } = await running({ holds: 2, kept: 1 })
    await vi.waitFor(async () => expect(await at()).toEqual(['unlocked', UNKNOWN]))
    await controller.stop()
  })

  it.each([
    ['resent at the start', undefined],
    ['left out at the start as unchanged', 1],
  ])('opened while the link was lost: now (%s)', async (_name, kept) => {
    const { node, controller, at, reconnect } = await running({
      holds: 1,
      restored: 'locked',
      ...(kept !== undefined ? { kept } : {}),
    })
    await vi.waitFor(async () => expect(await at()).toEqual(['locked', HOURS_AGO]))
    vi.setSystemTime(LATER)
    node.holds = 2
    await reconnect()
    await vi.waitFor(async () => expect(sinceLater(await at())).toEqual(['unlocked', LATER]))
    await controller.stop()
  })

  it('opened while the link was lost, and the first answer after it breaks off: still now', async () => {
    const { node, controller, at, reconnect } = await running({ holds: 1, restored: 'locked' })
    await vi.waitFor(async () => expect(await at()).toEqual(['locked', HOURS_AGO]))
    vi.setSystemTime(LATER)
    node.holds = 2
    node.breaks = ['after-cluster']
    await reconnect()
    await vi.waitFor(async () => expect(sinceLater(await at())).toEqual(['unlocked', LATER]))
    await controller.stop()
  })

  it('the same for a refresh read that broke off: the next one that completes tells it', async () => {
    const { node, controller, at } = await running({ holds: 1, restored: 'locked' })
    await vi.waitFor(async () => expect(await at()).toEqual(['locked', HOURS_AGO]))
    vi.setSystemTime(LATER)
    node.holds = 2
    node.breaks = ['after-cluster']
    await expect(controller.reinterviewNode('1')).rejects.toThrow('broke off')
    await controller.reinterviewNode('1')
    await vi.waitFor(async () => expect(sinceLater(await at())).toEqual(['unlocked', LATER]))
    await controller.stop()
  })

  it('a kept value the node answered with an error is not confirmed by the answer after it', async () => {
    const { controller, at, reconnect } = await running({
      holds: 1,
      kept: 1,
      breaks: 'after-refusal',
    })
    expect(await at()).toEqual(['locked', 0])
    await reconnect()
    expect(await at()).toEqual(['locked', 0])
    await controller.stop()
  })

  it('a value newer than the refusal is told, though the answer that carried it broke off', async () => {
    const { node, controller, at, reconnect } = await running({
      holds: 1,
      kept: 1,
      restored: 'locked',
      breaks: 'after-refusal',
    })
    vi.setSystemTime(LATER)
    node.holds = 2
    node.breaks = ['after-cluster']
    await reconnect()
    await vi.waitFor(async () => expect(sinceLater(await at())).toEqual(['unlocked', LATER]))
    await controller.stop()
  })

  it('a value stored by a broken answer is told, though the answer after that one refused it', async () => {
    const { node, controller, at, reconnect } = await running({ holds: 1, restored: 'locked' })
    await vi.waitFor(async () => expect(await at()).toEqual(['locked', HOURS_AGO]))
    vi.setSystemTime(LATER)
    node.holds = 2
    node.breaks = ['after-cluster', 'after-refusal']
    await reconnect()
    await vi.waitFor(async () => expect(sinceLater(await at())).toEqual(['unlocked', LATER]))
    await controller.stop()
  })

  /** A refresh read that took the value of now and ends only when told to. */
  const slowRead = async ({
    node,
    controller,
  }: Pick<Awaited<ReturnType<typeof running>>, 'node' | 'controller'>) => {
    let end = (): void => undefined
    node.stalls = new Promise((resolve) => {
      end = () => resolve()
    })
    const done = controller.reinterviewNode('1')
    await vi.waitFor(() => expect(node.stalls).toBeNull())
    return async (): Promise<void> => {
      end()
      await done
    }
  }

  it.each([
    ['it opened meanwhile', 1, 2, 'unlocked', LATER],
    ['it opened and was locked again meanwhile', 2, 1, 'locked', HOURS_AGO],
  ] as const)('a slow read ends after a newer answer that left the value out: %s', async (_name, then, now, state, stamp) => {
    const run = await running({ holds: 1, restored: 'locked' })
    const { node, controller, at, reconnect } = run
    await vi.waitFor(async () => expect(await at()).toEqual(['locked', HOURS_AGO]))
    vi.setSystemTime(LATER)
    node.holds = then
    const end = await slowRead(run)
    node.holds = now
    // The answer that carried the value breaks, the one after it leaves it out as stored.
    node.breaks = ['after-cluster']
    await reconnect()
    await vi.waitFor(async () => expect(sinceLater(await at())).toEqual([state, stamp]))
    await end()
    expect(sinceLater(await at())).toEqual([state, stamp])
    await controller.stop()
  })

  it('an older value a slow read left in the store is not told when the node then refuses it', async () => {
    const run = await running({ holds: 1, restored: 'locked' })
    const { node, controller, at, reconnect } = run
    await vi.waitFor(async () => expect(await at()).toEqual(['locked', HOURS_AGO]))
    vi.setSystemTime(LATER)
    const end = await slowRead(run)
    await node.push(2)
    await end()
    node.breaks = ['after-refusal']
    node.holds = 1
    await reconnect()
    expect(sinceLater(await at())).toEqual(['unlocked', LATER])
    await controller.stop()
  })

  it('a slow refresh read never puts back the value a push replaced meanwhile', async () => {
    const { node, controller, at, reconnect } = await running({ holds: 1, restored: 'locked' })
    await vi.waitFor(async () => expect(await at()).toEqual(['locked', HOURS_AGO]))
    const told: unknown[] = []
    controller.subscribe((r) => told.push(r.value))
    vi.setSystemTime(LATER)
    let end = (): void => undefined
    node.stalls = new Promise((resolve) => {
      end = () => resolve()
    })
    const refreshed = controller.reinterviewNode('1')
    await vi.waitFor(() => expect(node.stalls).toBeNull())
    await node.push(2)
    end()
    await refreshed
    expect(told).toEqual([2])
    expect(sinceLater(await at())).toEqual(['unlocked', LATER])
    // The answers after it are newer than the push again.
    node.holds = 1
    await reconnect()
    await vi.waitFor(() => expect(told).toEqual([2, 1]))
    await controller.stop()
  })

  it('a link lost and back with the same value moves nothing', async () => {
    const { controller, at, reconnect } = await running({ holds: 2, restored: 'unlocked' })
    vi.setSystemTime(LATER)
    await reconnect()
    expect(await at()).toEqual(['unlocked', HOURS_AGO])
    await controller.stop()
  })

  it('a fabric restarted in the same process still knows what it had read', async () => {
    const { node, controller, at } = await running({ holds: 1, restored: 'locked' })
    await controller.stop()
    matterNodes.remove('b1')
    vi.setSystemTime(LATER)
    node.holds = 2
    const next = controllerOf(node.peer)
    next.subscribe((r) => matterNodes.recordAttribute('b1', r))
    await next.start()
    await vi.waitFor(async () => expect(sinceLater(await at())).toEqual(['unlocked', LATER]))
    await next.stop()
  })
})
