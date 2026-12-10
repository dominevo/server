/**
 * The double-press opt-in lives only in the per-device settings store, is
 * edited through the two methods the kernel installs, and shows up as a
 * `double-press` twin of each press in the device's vocabulary (D1147).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  EventCategory,
  createEvent,
  type EventFire,
  type IEventBus,
  type RuntimeWriteFilter,
  type SystemEvent,
} from '@dominevo/types'
import {
  DoublePressDevice,
  withDoublePressEntries,
  type DoublePressSlice,
} from '../double-press-settings.js'

const DEVICE_ID = 9

const VOCABULARY = [
  { id: 'press_short', label: 'Short', source: { id: '1', label: 'Button 1' } },
  { id: 'press_short', label: 'Short', source: { id: '2', label: 'Button 2' } },
  { id: 'press_long', label: 'Long', source: { id: '1', label: 'Button 1' } },
]

function harness(stored: Record<string, unknown>, options: { readFails?: boolean } = {}) {
  const rows = new Map<number, Record<string, unknown>>([[DEVICE_ID, { ...stored }]])
  let state: Record<string, unknown> = {
    eventTypes: ['press_short', 'press_long'],
    vocabulary: VOCABULARY,
    lastEvent: null,
    eventCountSinceStart: 0,
  }
  const listeners = new Set<() => void>()
  let filter: RuntimeWriteFilter | null = null
  const commit = (composed: Record<string, unknown>): void => {
    state = filter === null ? composed : filter(composed, state)
    for (const l of [...listeners]) l()
  }
  const slice: DoublePressSlice = {
    get: () => state,
    patch: (partial) => commit({ ...state, ...partial }),
    filterWrites: (f) => {
      filter = f
    },
    subscribe: (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
  }
  const logger = { warn: vi.fn(), info: vi.fn() }
  const emitted: SystemEvent[] = []
  const bus: IEventBus = {
    emit: (event: SystemEvent) => {
      emitted.push(event)
    },
    subscribe: () => () => {},
    getRecent: () => [],
  }
  const device = new DoublePressDevice({
    deviceId: DEVICE_ID,
    logger,
    eventBus: bus,
    store: {
      read: async (id) => {
        if (options.readFails === true) throw new Error('store down')
        return rows.get(id) ?? {}
      },
      write: async (id, patch) => {
        rows.set(id, { ...rows.get(id), ...patch })
      },
    },
    slice: () => slice,
  })
  /** A driver's write: the whole slice replaced, as the real drivers do. */
  const driverWrites = (lastEvent: EventFire, count: number): void =>
    commit({
      eventTypes: ['press_short', 'press_long'],
      vocabulary: VOCABULARY,
      lastEvent,
      eventCountSinceStart: count,
    })
  return {
    device,
    rows,
    emitted,
    state: () => state,
    driverWrites,
    logger,
    listeners,
    filterInstalled: () => filter !== null,
  }
}

function fireAt(seq: number, sourceId: string): EventFire {
  return {
    deviceId: DEVICE_ID,
    eventType: 'press_short',
    sourceId,
    data: {},
    timestamp: seq,
    seq,
  }
}

function press(seq: number, sourceId: string): SystemEvent {
  const fire = fireAt(seq, sourceId)
  return createEvent(
    EventCategory.EventEmitted,
    { type: 'device', id: 'd', deviceId: DEVICE_ID, addonId: 'a' },
    fire,
  )
}

describe('withDoublePressEntries', () => {
  it('adds one double-press twin per button that has a press, and none when off', () => {
    const on = withDoublePressEntries(VOCABULARY, true)
    const twins = on.filter((e) => e.id === 'double-press')
    expect(twins.map((e) => e.source?.id)).toEqual(['1', '2'])
    expect(twins.every((e) => e.kind === 'double-press')).toBe(true)
    expect(withDoublePressEntries(on, false)).toEqual(VOCABULARY)
    expect(withDoublePressEntries(on, true)).toEqual(on)
  })
})

describe('a provider that already implements the methods', () => {
  it('keeps its own getOptions and setSettings and still gets the rest', async () => {
    const { device } = harness({})
    const own = {
      getOptions: vi.fn(async () => 'mine'),
      setSettings: vi.fn(async () => 'mine-set'),
    }
    const wrapped = device.wrapProvider('event-emitter', { ...own, getStatus: () => 'x' })
    expect(await Reflect.get(wrapped, 'getOptions')()).toBe('mine')
    expect(await Reflect.get(wrapped, 'setSettings')()).toBe('mine-set')
    expect(Reflect.get(wrapped, 'getStatus')()).toBe('x')
    const partial = device.wrapProvider('event-emitter', { getOptions: own.getOptions })
    expect(await Reflect.get(partial, 'getOptions')()).toBe('mine')
    expect(typeof Reflect.get(partial, 'setSettings')).toBe('function')
  })

  it('a class-instance provider keeps its prototype methods and private fields', async () => {
    const { device } = harness({})
    class Provider {
      readonly #secret = 'kept'
      async getStatus(): Promise<string> {
        return this.#secret
      }
      async getOptions(): Promise<string> {
        return `own ${this.#secret}`
      }
    }
    const wrapped = device.wrapProvider('event-emitter', new Provider())
    expect(await Reflect.get(wrapped, 'getStatus')()).toBe('kept')
    expect(await Reflect.get(wrapped, 'getOptions')()).toBe('own kept')
    expect(typeof Reflect.get(wrapped, 'setSettings')).toBe('function')
    expect(Object.keys(wrapped)).toEqual(
      expect.arrayContaining(['getStatus', 'getOptions', 'setSettings']),
    )
  })
})

describe('DoublePressDevice', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('a device with nothing stored is not opted in: presses go out at once', async () => {
    const { device, emitted } = harness({})
    await device.attach()
    device.eventBus.emit(press(1, '1'))
    expect(emitted).toHaveLength(1)
    expect(device.getOptions()).toMatchObject({
      supported: true,
      enabled: false,
      windowMs: 400,
    })
  })

  it('reads the stored opt-in at attach and pairs presses with the stored window', async () => {
    const { device, emitted, state } = harness({
      doublePressEnabled: true,
      doublePressWindowMs: 600,
    })
    await device.attach()
    device.eventBus.emit(press(1, '1'))
    vi.advanceTimersByTime(599)
    device.eventBus.emit(press(2, '1'))
    expect(emitted).toHaveLength(1)
    expect(emitted[0]?.data['eventType']).toBe('double-press')
    expect(Reflect.get(state(), 'lastEvent')).toMatchObject({
      eventType: 'double-press',
      seq: 2,
    })
  })

  it('setSettings writes the store, takes effect now, and adds the vocabulary', async () => {
    const { device, rows, emitted, state } = harness({})
    await device.attach()
    await device.setSettings({ enabled: true, windowMs: 500 })
    expect(rows.get(DEVICE_ID)).toMatchObject({
      doublePressEnabled: true,
      doublePressWindowMs: 500,
    })
    expect(Reflect.get(state(), 'eventTypes')).toContain('double-press')
    device.eventBus.emit(press(1, '1'))
    expect(emitted).toHaveLength(0)
    await device.setSettings({ enabled: false })
    expect(emitted).toHaveLength(1)
    expect(Reflect.get(state(), 'eventTypes')).not.toContain('double-press')
  })

  it('a held press is not in the slice: a driver write inside the window changes nothing', async () => {
    const { device, emitted, state, driverWrites } = harness({ doublePressEnabled: true })
    await device.attach()
    const first = fireAt(1, '1')
    device.eventBus.emit(press(1, '1'))
    driverWrites(first, 1)
    // what a recovery poll reads while the press is held
    expect(Reflect.get(state(), 'lastEvent')).toBeNull()
    expect(Reflect.get(state(), 'eventCountSinceStart')).toBe(0)
    vi.advanceTimersByTime(399)
    expect(Reflect.get(state(), 'lastEvent')).toBeNull()
    expect(emitted).toHaveLength(0)
    // the window ends: the single is released and only now named
    vi.advanceTimersByTime(1)
    expect(emitted).toHaveLength(1)
    expect(Reflect.get(state(), 'lastEvent')).toMatchObject({ seq: 1, eventType: 'press_short' })
    expect(Reflect.get(state(), 'eventCountSinceStart')).toBe(1)
  })

  it('a double replaces the first press in the slice, never the single', async () => {
    const { device, state, driverWrites } = harness({ doublePressEnabled: true })
    await device.attach()
    device.eventBus.emit(press(1, '1'))
    driverWrites(fireAt(1, '1'), 1)
    device.eventBus.emit(press(2, '1'))
    driverWrites(fireAt(2, '1'), 2)
    expect(Reflect.get(state(), 'lastEvent')).toMatchObject({
      eventType: 'double-press',
      seq: 2,
    })
    expect(Reflect.get(state(), 'eventCountSinceStart')).toBe(1)
  })

  it('a device that did not opt in keeps the slice exactly as the driver wrote it', async () => {
    const { device, state, driverWrites } = harness({})
    await device.attach()
    driverWrites(fireAt(1, '1'), 1)
    expect(Reflect.get(state(), 'lastEvent')).toMatchObject({ seq: 1 })
    expect(Reflect.get(state(), 'eventCountSinceStart')).toBe(1)
  })

  it('a store that does not answer leaves the device off, logged, and a later setSettings works', async () => {
    const { device, emitted, logger, listeners, filterInstalled } = harness({}, { readFails: true })
    await device.attach()
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('reading the opt-in failed'),
      expect.objectContaining({ tags: { deviceId: DEVICE_ID } }),
    )
    expect(filterInstalled()).toBe(true)
    expect(listeners.size).toBe(1)
    device.eventBus.emit(press(1, '1'))
    expect(emitted).toHaveLength(1)
    await device.setSettings({ enabled: true })
    device.eventBus.emit(press(2, '1'))
    expect(emitted).toHaveLength(1)
  })

  it('a press before the opt-in is read goes out and says so', () => {
    const { device, emitted, logger } = harness({ doublePressEnabled: true })
    device.eventBus.emit(press(1, '1'))
    expect(emitted).toHaveLength(1)
    expect(logger.info).toHaveBeenCalledWith(
      expect.stringContaining('not read yet'),
      expect.objectContaining({ tags: { deviceId: DEVICE_ID } }),
    )
  })

  it('dispose drops a held press with a log, stops its timer and the subscription', async () => {
    const { device, emitted, logger, listeners } = harness({ doublePressEnabled: true })
    await device.attach()
    device.eventBus.emit(press(1, '1'))
    expect(listeners.size).toBe(1)
    device.dispose()
    vi.advanceTimersByTime(5000)
    expect(emitted).toHaveLength(0)
    expect(listeners.size).toBe(0)
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('held press dropped'),
      expect.objectContaining({ tags: { deviceId: DEVICE_ID } }),
    )
  })

  it('refuses a window outside the bounds', async () => {
    const { device } = harness({})
    await device.attach()
    await expect(device.setSettings({ windowMs: 10 })).rejects.toThrow()
    await expect(device.setSettings({ windowMs: 5000 })).rejects.toThrow()
  })

  it('installs getOptions and setSettings on an event-emitter provider only', async () => {
    const { device } = harness({})
    const wrapped = device.wrapProvider('event-emitter', {})
    expect(typeof Reflect.get(wrapped, 'getOptions')).toBe('function')
    expect(typeof Reflect.get(wrapped, 'setSettings')).toBe('function')
    const other = {}
    expect(device.wrapProvider('switch', other)).toBe(other)
  })
})
