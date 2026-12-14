/**
 * planning#1234: a Home Assistant lock has no fires, so who operated it is read from
 * `changed_by` on the state that moved it and written to the slice's `lastOperation`.
 * The real device, driven through the same `broker.message` listener production uses.
 */
import { DeviceType, type IDeviceRuntimeState } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import type { HaEntityState } from '../../ha-types.js'
import { HaLockDevice } from '../ha-lock-device.js'

const BROKER_ID = 'ha-main'
const ENTITY_ID = 'lock.front_door'
const T0 = Date.parse('2026-12-14T08:00:00.000Z')
const T1 = Date.parse('2026-12-14T09:00:00.000Z')
const T2 = Date.parse('2026-12-14T10:00:00.000Z')

type Handler = (event: { readonly data: unknown }) => void

function makeLock(initialRuntimeState: Record<string, unknown> = {}) {
  let runtimeStateRef: IDeviceRuntimeState | null = null
  const handlers: Handler[] = []
  const ctx = {
    id: 99,
    stableId: 'ha:lock:99',
    parentDeviceId: null,
    deviceMeta: {
      type: DeviceType.Lock,
      name: 'Front door',
      location: null,
      disabled: false,
      addonId: 'homeassistant',
      metadata: {},
    },
    persistedConfig: {
      brokerId: BROKER_ID,
      entityId: ENTITY_ID,
      capabilities: ['lock-control'],
    },
    initialRuntimeState,
    eventBus: {
      emit: vi.fn(),
      subscribe: vi.fn((_f: unknown, handler: Handler) => {
        handlers.push(handler)
        return () => {}
      }),
      getRecent: vi.fn(() => []),
    },
    persistConfig: vi.fn(async () => {}),
    fetchDevice: vi.fn(async () => ({
      deviceState: { setCapSlice: vi.fn(async () => {}) },
    })),
    devices: {
      create: vi.fn(async () => null),
      allocateDeviceId: vi.fn(async () => 1),
      createContext: vi.fn(() => null),
      register: vi.fn(async () => {}),
      remove: vi.fn(async () => {}),
      decommission: vi.fn(async () => {}),
      getAll: vi.fn(async () => []),
      getChildren: vi.fn(async () => []),
    },
    bindRuntimeState: (rs: IDeviceRuntimeState) => {
      runtimeStateRef = rs
    },
    registerNativeCap: vi.fn((cap: { name: string; runtimeState?: unknown }) => {
      if (cap.runtimeState && runtimeStateRef) {
        runtimeStateRef.installCapSchema(
          cap.name,
          cap.runtimeState as Parameters<IDeviceRuntimeState['installCapSchema']>[1],
        )
      }
    }),
    api: {
      broker: {
        publish: { mutate: vi.fn() },
        subscribe: { mutate: vi.fn(async () => ({ subscriptionId: 'sub-1' })) },
        unsubscribe: { mutate: vi.fn(async () => {}) },
      },
    },
    logger: {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      child: vi.fn(),
      withTags: vi.fn(),
    },
    // Test boundary: the stub carries only what the device reads.
  } as unknown as import('@dominevo/types').DeviceContext
  const device = new HaLockDevice(ctx)
  return {
    push: (state: string, at: number, attributes: Record<string, unknown> = {}) => {
      const iso = new Date(at).toISOString()
      const payload: HaEntityState = {
        entity_id: ENTITY_ID,
        state,
        attributes,
        last_changed: iso,
        last_updated: iso,
      }
      for (const handler of handlers)
        handler({ data: { brokerId: BROKER_ID, key: ENTITY_ID, payload } })
    },
    slice: (): Record<string, unknown> | undefined =>
      device.runtimeState.getCapState('lock-control'),
  }
}

/** A lock whose first read (a seed, no operation) has already happened: a known prior. */
function makeKnownLock(state: 'locked' | 'unlocked') {
  const lock = makeLock()
  lock.push(state, T0)
  return lock
}

describe('HA lock: who operated it (changed_by -> lastOperation)', () => {
  it('a real unlock with a named changed_by writes the principal', () => {
    const lock = makeKnownLock('locked')
    lock.push('unlocked', T1, { changed_by: 'Anna via keypad' })
    expect(lock.slice()).toMatchObject({
      state: 'unlocked',
      lastChangedAt: T1,
      lastOperation: {
        operation: 'unlock',
        at: T1,
        principal: {
          kind: 'lock-user',
          userRef: null,
          name: 'Anna',
          method: 'pin',
          source: 'ha:changed_by',
        },
      },
    })
  })

  it('a bare method token carries the method and no name', () => {
    const lock = makeKnownLock('unlocked')
    lock.push('locked', T1, { changed_by: 'Auto lock operation' })
    expect(lock.slice()).toMatchObject({
      lastOperation: {
        operation: 'lock',
        at: T1,
        principal: { name: null, method: 'auto' },
      },
    })
  })

  it('a plain name is a name with an unknown method', () => {
    const lock = makeKnownLock('locked')
    lock.push('unlocked', T1, { changed_by: 'Marco Rossi' })
    expect(lock.slice()).toMatchObject({
      lastOperation: { principal: { name: 'Marco Rossi', method: 'unknown' } },
    })
  })

  it('changed_by absent: the change is recorded, the principal is null - never invented', () => {
    const lock = makeKnownLock('locked')
    lock.push('unlocked', T1, {})
    expect(lock.slice()).toMatchObject({
      lastOperation: { operation: 'unlock', at: T1, principal: null },
    })
  })

  it('an old slice with no lastOperation still reads and gains it on the next change', () => {
    const lock = makeKnownLock('locked')
    expect(lock.slice()).not.toHaveProperty('lastOperation')
    lock.push('unlocked', T1, { changed_by: 'Keypad' })
    expect(lock.slice()).toHaveProperty('lastOperation')
  })

  it('a repeat of the same state keeps the earlier operation (and who did it)', () => {
    const lock = makeKnownLock('locked')
    lock.push('unlocked', T1, { changed_by: 'Anna via keypad' })
    lock.push('unlocked', T2, { changed_by: 'Someone else' })
    expect(lock.slice()).toMatchObject({
      lastChangedAt: T1,
      lastOperation: { at: T1, principal: { name: 'Anna' } },
    })
  })

  it('a transitional state is no operation: the previous one is kept', () => {
    const lock = makeKnownLock('locked')
    lock.push('unlocked', T1, { changed_by: 'Anna via keypad' })
    lock.push('locking', T2, { changed_by: 'Remote' })
    expect(lock.slice()).toMatchObject({
      state: 'locking',
      lastOperation: { at: T1, principal: { name: 'Anna' } },
    })
  })

  it('a replay after an outage that seeds the value names nobody and invents no operation', () => {
    const lock = makeLock()
    lock.push('unavailable', T0)
    lock.push('unlocked', T1, { changed_by: 'Anna via keypad' })
    expect(lock.slice()).not.toHaveProperty('lastOperation')
  })

  it('the first push with no prior slice is a seed, not an operation', () => {
    const lock = makeLock()
    lock.push('unlocked', T1, { changed_by: 'Anna via keypad' })
    expect(lock.slice()).toMatchObject({ state: 'unlocked', lastChangedAt: T1 })
    expect(lock.slice()).not.toHaveProperty('lastOperation')
  })
})
