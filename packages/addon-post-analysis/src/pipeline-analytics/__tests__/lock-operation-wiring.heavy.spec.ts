/**
 * The WIRING of the lock settle (planning#1234): `settleLockOperation` is one call in
 * `handleSensorStateChanged`, and its own spec stays green with that call deleted. This boots
 * the addon, emits a lock edge whose `lastOperation` is still the PREVIOUS user's, lets the
 * new operation land 300 ms later, and reads which user the notification hand-off carries.
 */
import { EventCategory, type SensorEvent } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeDeviceStateChangedEvent } from '../../__tests__/support/events.js'
import { LinkedCamerasCache } from '../services/event-kinds.js'
import { LockOpenerIntake } from '../services/lock-opener-intake.js'
import { NotificationCenter } from '../../notification-center/index.js'
import type { NcSensorEdgeFacts } from '../../notification-center/sensor-edge-facts.js'
import {
  bootSensorWiring,
  SENSOR_WIRING_SENSOR_ID,
  type SensorWiringBooted,
} from './sensor-wiring-harness.js'

const LOCK_ID = SENSOR_WIRING_SENSOR_ID
const alice = { kind: 'lock-user', userRef: '3', name: 'Alice', method: 'pin', source: 'matter' }
const bob = { kind: 'lock-user', userRef: '4', name: 'Bob', method: 'rfid', source: 'matter' }
const op = (principal: typeof alice, at: number) => ({ operation: 'unlock', at, principal })

describe('a lock operation that lands after its state edge', () => {
  let booted: SensorWiringBooted | undefined

  afterEach(async () => {
    vi.restoreAllMocks()
    if (booted) await booted.addon.shutdown()
    booted = undefined
  })

  it('hands the rules the user who acted, not the previous one', async () => {
    const handed: SensorEvent[] = []
    vi.spyOn(NotificationCenter.prototype, 'onSensorEventPersisted').mockImplementation((ev) => {
      handed.push(ev)
    })
    booted = await bootSensorWiring({})
    const { bus, deviceManager } = booted
    const now = Date.now()
    const stale = { state: 'unlocked', lastChangedAt: now, lastOperation: op(alice, now - 60_000) }
    deviceManager.setRuntimeState(LOCK_ID, { 'lock-control': stale })
    bus.bus.emit(
      makeDeviceStateChangedEvent(LOCK_ID, 'lock-control', {
        state: 'locked',
        lastChangedAt: now - 5000,
      }),
    )
    bus.bus.emit(makeDeviceStateChangedEvent(LOCK_ID, 'lock-control', stale))
    setTimeout(() => {
      deviceManager.setRuntimeState(LOCK_ID, {
        'lock-control': { ...stale, lastOperation: op(bob, Date.now()) },
      })
    }, 300)

    await vi.waitFor(() => expect(handed.length).toBeGreaterThan(0), { timeout: 4000 })
    const unlockEdge = handed.find((ev) => JSON.stringify(ev.value).includes('"unlocked"'))
    expect(JSON.stringify(unlockEdge?.value)).toContain('Bob')
    expect(JSON.stringify(unlockEdge?.value)).not.toContain('Alice')
  })

  it('starts the camera capture at the edge, never behind the settle (a hung read holds only the rules)', async () => {
    const begun: number[] = []
    vi.spyOn(NotificationCenter.prototype, 'beginLinkedStills').mockImplementation(() => {
      begun.push(Date.now())
      return undefined
    })
    vi.spyOn(NotificationCenter.prototype, 'onSensorEvent').mockImplementation(() => {})
    booted = await bootSensorWiring({
      links: [
        [101, [{ deviceId: LOCK_ID, name: 'Porta' }]],
        [102, [{ deviceId: LOCK_ID, name: 'Porta' }]],
      ],
    })
    const { bus, deviceManager } = booted
    const now = Date.now()
    const stale = { state: 'unlocked', lastChangedAt: now, lastOperation: op(alice, now - 60_000) }
    deviceManager.setRuntimeState(LOCK_ID, { 'lock-control': stale })
    bus.bus.emit(
      makeDeviceStateChangedEvent(LOCK_ID, 'lock-control', {
        state: 'locked',
        lastChangedAt: now - 5000,
      }),
    )
    // A read that never answers: the settle can only end by its own deadline.
    vi.spyOn(deviceManager.api.deviceManager.loadRuntimeState, 'query').mockImplementation(
      () => new Promise(() => {}),
    )
    const emittedAt = Date.now()
    bus.bus.emit(makeDeviceStateChangedEvent(LOCK_ID, 'lock-control', stale))

    await vi.waitFor(() => expect(begun.length).toBe(1), { timeout: 1000 })
    expect((begun[0] ?? Infinity) - emittedAt).toBeLessThan(1000)
  })

  it('hands the rules the second edge of one opening as repeated (planning#1683)', async () => {
    const handed: (readonly [string, boolean])[] = []
    vi.spyOn(NotificationCenter.prototype, 'onSensorEventPersisted').mockImplementation(
      (ev, _marker, edge) => {
        const state = Object.entries(ev.value ?? {}).find(([key]) => key === 'state')?.[1]
        handed.push([String(state), edge?.repeated === true])
      },
    )
    booted = await bootSensorWiring({})
    const { bus } = booted
    const now = Date.now()
    const word = (state: string, lastChangedAt: number) =>
      bus.bus.emit(makeDeviceStateChangedEvent(LOCK_ID, 'lock-control', { state, lastChangedAt }))
    word('locked', now - 5000)
    word('door-open', now)
    await vi.waitFor(() => expect(handed.length).toBe(1), { timeout: 2000 })
    word('unlocked', now + 1)
    await vi.waitFor(() => expect(handed.length).toBe(2), { timeout: 2000 })
    expect(handed).toEqual([
      ['door-open', false],
      ['unlocked', true],
    ])
  })

  it('hands the rules the person whose command opened a lock that names nobody (planning#1683)', async () => {
    const handed: NcSensorEdgeFacts[] = []
    vi.spyOn(NotificationCenter.prototype, 'onSensorEventPersisted').mockImplementation(
      (_ev, _marker, edge) => {
        if (edge !== undefined) handed.push(edge)
      },
    )
    booted = await bootSensorWiring({})
    const { bus } = booted
    const now = Date.now()
    const word = (state: string, lastChangedAt: number) =>
      bus.bus.emit(makeDeviceStateChangedEvent(LOCK_ID, 'lock-control', { state, lastChangedAt }))
    word('locked', now - 5000)
    word('unlocked', now)
    // The command was asked for before the bolt moved, and returns AFTER it.
    setTimeout(() => {
      bus.bus.emit({
        id: 'cmd-1',
        timestamp: new Date(),
        source: { type: 'device', id: LOCK_ID },
        category: EventCategory.DeviceCommandSettled,
        data: {
          deviceId: LOCK_ID,
          action: 'lock.unlock',
          outcome: 'ok',
          actor: { kind: 'user', userId: 'u-1', username: 'anna', credential: 'session' },
          at: now - 300,
        },
      })
    }, 200)
    await vi.waitFor(() => expect(handed.length).toBeGreaterThan(0), { timeout: 4000 })
    expect(await handed.at(-1)?.lockCommandBy).toEqual({ kind: 'named', name: 'anna' })
  })
})

/** The alarm's only way to hear a lock is this hand-off (planning#1683). */
describe('the hand-off of a lock edge, which is the alarm’s', () => {
  let booted: SensorWiringBooted | undefined

  afterEach(async () => {
    vi.restoreAllMocks()
    if (booted) await booted.addon.shutdown()
    booted = undefined
  })

  /** Every edge of the lock as it is handed over: its state word, and how long after `t0`. */
  async function listen(): Promise<{
    readonly handed: (readonly [string, number])[]
    /** The state words handed over after a later opening of the lock. */
    readonly overtaken: string[]
    readonly word: (state: string, extra?: Record<string, unknown>) => void
    readonly booted: SensorWiringBooted
  }> {
    const handed: (readonly [string, number])[] = []
    const overtaken: string[] = []
    const t0 = Date.now()
    vi.spyOn(NotificationCenter.prototype, 'onSensorEventPersisted').mockImplementation(
      (ev, _marker, edge) => {
        const state = Object.entries(ev.value ?? {}).find(([key]) => key === 'state')?.[1]
        handed.push([String(state), Date.now() - t0])
        if (edge?.overtaken === true) overtaken.push(String(state))
      },
    )
    const wired = await bootSensorWiring({})
    booted = wired
    return {
      handed,
      overtaken,
      booted: wired,
      word: (state, extra = {}) =>
        wired.bus.bus.emit(
          makeDeviceStateChangedEvent(LOCK_ID, 'lock-control', {
            state,
            lastChangedAt: Date.now(),
            ...extra,
          }),
        ),
    }
  }
  const states = (handed: readonly (readonly [string, number])[]) => handed.map(([s]) => s)

  it('an opening nobody explains is handed over at once, not after the search for who', async () => {
    const { handed, word } = await listen()
    word('locked') // The first reading is what the lock was found in, not an edge.
    const openedAt = Date.now()
    word('unlocked')
    await vi.waitFor(() => expect(handed).toHaveLength(1), { timeout: 4000, interval: 5 })
    expect(Date.now() - openedAt).toBeLessThan(500)
  })

  it('an opening and a locking 400 ms later arrive in that order', async () => {
    const { handed, overtaken, word, booted: wired } = await listen()
    word('locked') // The first reading is what the lock was found in, not an edge.
    // The opening's operation never lands (the settle runs its whole bound); the locking's is there.
    const now = Date.now()
    const old = op(alice, now - 60_000)
    wired.deviceManager.setRuntimeState(LOCK_ID, { 'lock-control': { lastOperation: old } })
    word('unlocked', { lastOperation: old })
    await new Promise<void>((resolve) => setTimeout(resolve, 400))
    word('locked', { lastOperation: { operation: 'lock', at: Date.now(), principal: bob } })
    await vi.waitFor(() => expect(handed).toHaveLength(2), { timeout: 6000 })
    expect(states(handed)).toEqual(['unlocked', 'locked'])
    expect(overtaken).toEqual([])
  }, 10_000)

  it('an opening never waits for the locking before it, whose operation is late', async () => {
    const { handed, overtaken, word, booted: wired } = await listen()
    word('unlocked')
    await vi.waitFor(() => expect(handed).toHaveLength(1), { timeout: 4000 })
    handed.splice(0)
    // The locking's operation never lands: the settle runs its whole bound.
    const old = op(alice, Date.now() - 60_000)
    wired.deviceManager.setRuntimeState(LOCK_ID, { 'lock-control': { lastOperation: old } })
    word('locked', { lastOperation: old })
    await new Promise<void>((resolve) => setTimeout(resolve, 300))
    const openedAt = Date.now()
    word('unlocked', { lastOperation: op(bob, openedAt) })
    await vi.waitFor(() => expect(handed).toHaveLength(1), { timeout: 4000, interval: 5 })
    expect(Date.now() - openedAt).toBeLessThan(500)
    expect(states(handed)).toEqual(['unlocked'])
    // The locking still arrives, and says that the lock opened after it.
    await vi.waitFor(() => expect(handed).toHaveLength(2), { timeout: 4000 })
    expect(states(handed)).toEqual(['unlocked', 'locked'])
    expect(overtaken).toEqual(['locked'])
  }, 10_000)

  it('nor for one that hangs', async () => {
    const { handed, word } = await listen()
    word('unlocked')
    await vi.waitFor(() => expect(handed).toHaveLength(1), { timeout: 4000 })
    handed.splice(0)
    const hung = vi
      .spyOn(LinkedCamerasCache.prototype, 'camerasFor')
      .mockImplementationOnce(() => new Promise(() => {}))
    word('locked')
    await vi.waitFor(() => expect(hung).toHaveBeenCalled(), { timeout: 2000 })
    const openedAt = Date.now()
    word('unlocked')
    await vi.waitFor(() => expect(handed).toHaveLength(1), { timeout: 4000, interval: 5 })
    expect(Date.now() - openedAt).toBeLessThan(500)
    expect(states(handed)).toEqual(['unlocked'])
  }, 10_000)

  it.each([
    ['rejects', () => Promise.reject(new Error('store down'))],
    [
      'throws',
      () => {
        throw new Error('store down')
      },
    ],
  ])('a search that %s costs the name, never the edge', async (_how, fails) => {
    vi.spyOn(LockOpenerIntake.prototype, 'commandBy').mockImplementation(fails)
    const { handed, word } = await listen()
    word('locked')
    word('unlocked')
    await vi.waitFor(() => expect(handed).toHaveLength(1), { timeout: 2000 })
    expect(states(handed)).toEqual(['unlocked'])
  })
})
