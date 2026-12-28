/** What the lock's own slices let the hub say of an edge nobody explains (planning#1702). */
import { EventCategory, type SystemEvent } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../__tests__/test-helpers.js'
import { LockOpenerIntake } from '../lock-opener-intake.js'

const LOCK = 5002
const T0 = 1_700_000_000_000

const toldToLock: SystemEvent = {
  id: 'c1',
  timestamp: new Date(T0 - 4_000),
  source: { type: 'device', id: LOCK },
  category: EventCategory.DeviceCommandSettled,
  data: {
    deviceId: LOCK,
    action: 'lock.lock',
    outcome: 'ok',
    actor: { kind: 'addon', addonId: 'x' },
    at: T0 - 4_000,
  },
}
const change = (slice: Record<string, unknown>) => ({
  deviceId: LOCK,
  capName: 'lock-control',
  slice,
})
const NOT_HOME = change({ state: 'unlocked', notFullyLocked: true, lastChangedAt: T0 })
const DOOR = change({
  state: 'door-open',
  boltState: 'unlocked',
  notFullyLocked: true,
  lastChangedAt: T0,
})

describe('a lock told to lock that reads not fully locked', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: T0 })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  /** The edge is `NOT_HOME`; the slices after it arrive one second apart. */
  async function answer(
    after: readonly ReturnType<typeof change>[],
    behindOpenDoor = false,
  ): Promise<unknown> {
    vi.setSystemTime(T0)
    const intake = new LockOpenerIntake(() => ({
      logger: makeSilentLogger(),
      names: {
        accountNames: async () => new Map(),
        addonNames: async () => new Map(),
        actionNames: async () => new Map(),
        blockNames: async () => new Map(),
      },
    }))
    intake.onSystemEvent(toldToLock)
    intake.onSlice(behindOpenDoor ? DOOR : NOT_HOME)
    const by = intake.whoOpened({ data: NOT_HOME, eventTs: T0, startedAt: T0, behindOpenDoor })
    for (const slice of after) {
      await vi.advanceTimersByTimeAsync(900)
      intake.onSlice(slice)
    }
    await vi.advanceTimersByTimeAsync(5_000)
    return by
  }

  it('says that it is not fully locked', async () => {
    expect(await answer([])).toEqual({ kind: 'not-fully-locked' })
  })

  it('a door that opened meanwhile, even for a moment, takes that back', async () => {
    expect(await answer([DOOR])).toBeNull()
    expect(await answer([DOOR, NOT_HOME])).toBeNull()
  })

  it('a bolt that moved behind an open door never says it', async () => {
    expect(await answer([], true)).toBeNull()
    expect(await answer([NOT_HOME], true)).toBeNull()
  })
})
