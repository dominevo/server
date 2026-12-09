/**
 * A device that opted in gets ONE `double-press` event for two presses of the
 * same button inside its window, and no single (D1147). Everything else is
 * untouched: a device that did not opt in emits at once, a different button
 * never pairs, a press that is not a `press` kind passes through.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  EventCategory,
  createEvent,
  type EventFire,
  type IEventBus,
  type IScopedLogger,
  type SystemEvent,
} from '@dominevo/types'
import { gateEventBus, DoublePressGate } from '../double-press-gate.js'

const DEVICE_ID = 5

function fireOf(over: Partial<EventFire> & Pick<EventFire, 'seq'>): EventFire {
  return {
    deviceId: DEVICE_ID,
    eventType: 'press_short',
    data: {},
    timestamp: 1000 + over.seq,
    ...over,
  }
}

function eventOf(fire: EventFire): SystemEvent {
  return createEvent(
    EventCategory.EventEmitted,
    { type: 'device', id: 'dev', deviceId: DEVICE_ID, addonId: 'a' },
    fire,
  )
}

function setup(config: { enabled: boolean; windowMs: number } | null) {
  const emitted: SystemEvent[] = []
  const released: EventFire[] = []
  const warn = vi.fn<IScopedLogger['warn']>()
  const info = vi.fn<IScopedLogger['info']>()
  const gate = new DoublePressGate({
    deviceId: DEVICE_ID,
    logger: { warn, info },
    kindOf: (fire) => (fire.eventType.startsWith('press_short') ? 'press' : 'long-press'),
    emit: (event) => emitted.push(event),
    onRelease: (fire) => released.push(fire),
  })
  gate.setConfig(config)
  return { gate, emitted, released, warn, info }
}

describe('DoublePressGate', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('two presses of one button in the window make one double and no single', () => {
    const { gate, emitted, released } = setup({ enabled: true, windowMs: 400 })
    gate.offer(eventOf(fireOf({ seq: 1, sourceId: '1' })))
    vi.advanceTimersByTime(200)
    gate.offer(eventOf(fireOf({ seq: 2, sourceId: '1' })))
    vi.advanceTimersByTime(1000)
    expect(emitted).toHaveLength(1)
    expect(emitted[0]?.category).toBe(EventCategory.EventEmitted)
    expect(emitted[0]?.data).toMatchObject({
      deviceId: DEVICE_ID,
      eventType: 'double-press',
      sourceId: '1',
      seq: 2,
    })
    expect(released).toHaveLength(1)
    expect(released[0]?.eventType).toBe('double-press')
  })

  it('one press is released as the single, delayed by the window', () => {
    const { gate, emitted, released } = setup({ enabled: true, windowMs: 400 })
    gate.offer(eventOf(fireOf({ seq: 1, sourceId: '1' })))
    expect(emitted).toHaveLength(0)
    expect(released).toHaveLength(0)
    vi.advanceTimersByTime(399)
    expect(emitted).toHaveLength(0)
    expect(released).toHaveLength(0)
    vi.advanceTimersByTime(1)
    expect(emitted).toHaveLength(1)
    expect(released.map((f) => f.seq)).toEqual([1])
    expect(emitted[0]?.data).toMatchObject({
      eventType: 'press_short',
      seq: 1,
    })
  })

  it('presses of different sources never pair', () => {
    const { gate, emitted } = setup({ enabled: true, windowMs: 400 })
    gate.offer(eventOf(fireOf({ seq: 1, sourceId: '1' })))
    gate.offer(eventOf(fireOf({ seq: 2, sourceId: '2' })))
    vi.advanceTimersByTime(400)
    expect(emitted.map((e) => e.data['eventType'])).toEqual(['press_short', 'press_short'])
  })

  it('a device that did not opt in emits at once, whatever the press', () => {
    for (const config of [null, { enabled: false, windowMs: 400 }]) {
      const { gate, emitted, released } = setup(config)
      gate.offer(eventOf(fireOf({ seq: 1, sourceId: '1' })))
      gate.offer(eventOf(fireOf({ seq: 2, sourceId: '1' })))
      expect(emitted).toHaveLength(2)
      expect(released).toHaveLength(0)
    }
  })

  it('a press that is not a press kind passes through at once', () => {
    const { gate, emitted, released } = setup({ enabled: true, windowMs: 400 })
    gate.offer(eventOf(fireOf({ seq: 1, sourceId: '1', eventType: 'press_long' })))
    expect(emitted).toHaveLength(1)
    expect(released.map((f) => f.seq)).toEqual([1])
  })

  it('turning the opt-in off releases a held press and logs it', () => {
    const { gate, emitted, info } = setup({ enabled: true, windowMs: 400 })
    gate.offer(eventOf(fireOf({ seq: 1, sourceId: '1' })))
    gate.setConfig({ enabled: false, windowMs: 400 })
    expect(emitted).toHaveLength(1)
    expect(info).toHaveBeenCalledWith(
      expect.stringContaining('released'),
      expect.objectContaining({ tags: { deviceId: DEVICE_ID } }),
    )
    vi.advanceTimersByTime(1000)
    expect(emitted).toHaveLength(1)
  })
})

describe('gateEventBus', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('routes a device event through the gate and everything else straight on', () => {
    const forwarded: SystemEvent[] = []
    const inner: IEventBus = {
      emit: (event: SystemEvent) => {
        forwarded.push(event)
      },
      subscribe: () => () => {},
      getRecent: () => [],
    }
    const { gate } = setup({ enabled: true, windowMs: 400 })
    const bus = gateEventBus(inner, gate)
    bus.emit(eventOf(fireOf({ seq: 1, sourceId: '1' })))
    bus.emit(
      createEvent(
        EventCategory.EventEmitted,
        { type: 'device', id: 'x', deviceId: 99, addonId: 'a' },
        fireOf({ seq: 1, deviceId: 99 }),
      ),
    )
    // another device's fire is not ours: forwarded on the spot; ours is held.
    expect(forwarded).toHaveLength(1)
    expect(forwarded[0]?.data['deviceId']).toBe(99)
  })

  it('a device that is not opted in is never parsed', () => {
    const inner: IEventBus = {
      emit: () => {},
      subscribe: () => () => {},
      getRecent: () => [],
    }
    const { gate } = setup({ enabled: false, windowMs: 400 })
    const parse = vi.spyOn(gate, 'ownFire')
    gateEventBus(inner, gate).emit(eventOf(fireOf({ seq: 1, sourceId: '1' })))
    expect(parse).not.toHaveBeenCalled()
  })
})
