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

function harness(stored: Record<string, unknown>) {
  const rows = new Map<number, Record<string, unknown>>([[DEVICE_ID, { ...stored }]])
  let state: Record<string, unknown> = {
    eventTypes: ['press_short', 'press_long'],
    vocabulary: VOCABULARY,
    lastEvent: null,
    eventCountSinceStart: 0,
  }
  const listeners = new Set<() => void>()
  const slice: DoublePressSlice = {
    get: () => state,
    patch: (partial) => {
      state = { ...state, ...partial }
      for (const l of [...listeners]) l()
    },
    subscribe: (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
  }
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
    logger: { warn: vi.fn(), info: vi.fn() },
    eventBus: bus,
    store: {
      read: async (id) => rows.get(id) ?? {},
      write: async (id, patch) => {
        rows.set(id, { ...rows.get(id), ...patch })
      },
    },
    slice: () => slice,
  })
  return { device, rows, emitted, state: () => state }
}

function press(seq: number, sourceId: string): SystemEvent {
  const fire: EventFire = {
    deviceId: DEVICE_ID,
    eventType: 'press_short',
    sourceId,
    data: {},
    timestamp: seq,
    seq,
  }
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
