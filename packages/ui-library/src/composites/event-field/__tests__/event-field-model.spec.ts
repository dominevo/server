import { describe, expect, it } from 'vitest'
import { canLeaveColumn, eventFieldColumnIds, initialEventStep } from '../event-field-model'

describe('eventFieldColumnIds', () => {
  it('device first: device, event, options', () => {
    expect(eventFieldColumnIds('device-first', true)).toEqual(['device', 'event', 'options'])
  })
  it('event first swaps the first two', () => {
    expect(eventFieldColumnIds('event-first', true)).toEqual(['event', 'device', 'options'])
  })
  it('no options means two columns', () => {
    expect(eventFieldColumnIds('device-first', false)).toEqual(['device', 'event'])
  })
})

describe('canLeaveColumn', () => {
  const base = { deviceId: null, eventChosen: false, eventsAlways: false }
  it('device first: the device column waits for a device unless events are always listed', () => {
    expect(canLeaveColumn('device', 'device-first', base)).toBe(false)
    expect(canLeaveColumn('device', 'device-first', { ...base, deviceId: 4 })).toBe(true)
    expect(canLeaveColumn('device', 'device-first', { ...base, eventsAlways: true })).toBe(true)
  })
  it('the event column waits for an event', () => {
    expect(canLeaveColumn('event', 'device-first', base)).toBe(false)
    expect(canLeaveColumn('event', 'event-first', { ...base, eventChosen: true })).toBe(true)
  })
  it('event first: the device column is optional once an event is chosen', () => {
    expect(canLeaveColumn('device', 'event-first', base)).toBe(true)
  })
})

describe('initialEventStep', () => {
  it('opens on the last step when a choice exists', () => {
    expect(initialEventStep(true, 3)).toBe(2)
    expect(initialEventStep(false, 3)).toBe(0)
  })
})
