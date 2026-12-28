import { NcRuleInputSchema, type SensorEvent } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  deviceEventRuleMayFireOnKind,
  evaluateRule,
  isTriggerOffSubject,
  presentConditionIds,
  subjectFromSensorEvent,
} from '../rule-engine.js'

// The live "Allagamento" rule (D640): flood sensors, water detected vs back to dry.
const FLOOD_SENSOR = 3223
const CAMERA = 101

function event(kind: string, value: Record<string, unknown> | null): SensorEvent {
  return {
    id: '7',
    deviceId: CAMERA,
    sourceDeviceId: FLOOD_SENSOR,
    kind,
    value,
    timestamp: 1000,
  }
}

function rule(conditions: Record<string, unknown>) {
  return NcRuleInputSchema.parse({
    name: 'Allagamento',
    delivery: 'device-event',
    targets: [{ targetId: 't' }],
    conditions,
  })
}

const judge = (r: ReturnType<typeof rule>, ev: SensorEvent) =>
  evaluateRule(r, subjectFromSensorEvent(ev))

const WET = event('flood', { flooded: true, lastChangedAt: 900 })
const DRY = event('flood', { flooded: false, lastChangedAt: 900 })

describe('the subject carries which way a boolean sensor moved', () => {
  it('raised on water, cleared on dry, absent when the slice cannot say', () => {
    expect(subjectFromSensorEvent(WET).sensorRaised).toBe(true)
    expect(subjectFromSensorEvent(DRY).sensorRaised).toBe(false)
    expect(subjectFromSensorEvent(event('flood', null)).sensorRaised).toBeUndefined()
    expect(subjectFromSensorEvent(event('doorbell', {})).sensorRaised).toBeUndefined()
  })
})

describe('sensorTransition (D640)', () => {
  it('absent = both edges, exactly as before', () => {
    const r = rule({ sensorKinds: ['flood'] })
    expect(judge(r, WET).matched).toBe(true)
    expect(judge(r, DRY).matched).toBe(true)
  })

  it('raised fires on water detected and refuses back-to-dry, by name', () => {
    const r = rule({ sensorKinds: ['flood'], sensorTransition: 'raised' })
    expect(judge(r, WET).matched).toBe(true)
    const dry = judge(r, DRY)
    expect(dry.matched).toBe(false)
    expect(dry.failedCondition).toBe('sensorTransition')
  })

  it('cleared is the mirror', () => {
    const r = rule({ sensorKinds: ['flood'], sensorTransition: 'cleared' })
    expect(judge(r, DRY).matched).toBe(true)
    expect(judge(r, WET).failedCondition).toBe('sensorTransition')
  })

  it('an UNREADABLE reading passes — a flood alert never goes silent on a bad read', () => {
    const r = rule({ sensorKinds: ['flood'], sensorTransition: 'raised' })
    expect(judge(r, event('flood', null)).matched).toBe(true)
    expect(judge(r, event('flood', { flooded: 'unknown' })).matched).toBe(true)
  })

  it('an UNKNOWN kind passes — there is no raise to compare', () => {
    const r = rule({ sensorTransition: 'cleared' })
    expect(judge(r, event('doorbell', { lastEvent: null })).matched).toBe(true)
  })

  it('is named in the "why it fired" summary', () => {
    expect(presentConditionIds({ sensorTransition: 'raised' })).toContain('sensorTransition')
    expect(presentConditionIds({})).not.toContain('sensorTransition')
    expect(judge(rule({ sensorTransition: 'raised' }), WET).matchedOn).toContain('sensorTransition')
  })
})

describe('appliance cycle — "the dishwasher has finished"', () => {
  const DISHWASHER = 9001
  const cycle = (running: boolean | null): SensorEvent => ({
    id: '9',
    deviceId: DISHWASHER,
    sourceDeviceId: DISHWASHER,
    kind: 'appliance-cycle',
    value: {
      running,
      phase: running === false ? 'Finished' : 'Run',
      since: 1000,
    },
    timestamp: 1000,
  })
  const finished = rule({
    devices: [DISHWASHER],
    sensorKinds: ['appliance-cycle'],
    sensorTransition: 'cleared',
  })

  it('fires on the finish and refuses the start', () => {
    expect(judge(finished, cycle(false)).matched).toBe(true)
    const start = judge(finished, cycle(true))
    expect(start.matched).toBe(false)
    expect(start.failedCondition).toBe('sensorTransition')
  })

  it('a started rule is the mirror', () => {
    const started = rule({
      devices: [DISHWASHER],
      sensorKinds: ['appliance-cycle'],
      sensorTransition: 'raised',
    })
    expect(judge(started, cycle(true)).matched).toBe(true)
    expect(judge(started, cycle(false)).failedCondition).toBe('sensorTransition')
  })
})

describe('a lock - "tell me when it is opened" (planning#1683)', () => {
  const LOCK = 961
  const lock = (value: Record<string, unknown> | null): SensorEvent => ({
    id: '11',
    deviceId: LOCK,
    sourceDeviceId: LOCK,
    kind: 'lock',
    value,
    timestamp: 1000,
  })
  const word = (state: string) => lock({ state, lastChangedAt: 1000 })
  const opened = rule({ sensorKinds: ['lock'], sensorTransition: 'raised' })
  const locked = rule({ sensorKinds: ['lock'], sensorTransition: 'cleared' })
  const every = rule({ sensorKinds: ['lock'] })

  it('opens on unlocked and on the latch, and refuses the lock by name', () => {
    expect(judge(opened, word('unlocked')).matched).toBe(true)
    expect(judge(opened, word('door-open')).matched).toBe(true)
    expect(judge(opened, word('locked')).failedCondition).toBe('sensorTransition')
  })

  it('locks on locked only', () => {
    expect(judge(locked, word('locked')).matched).toBe(true)
    expect(judge(locked, word('unlocked')).failedCondition).toBe('sensorTransition')
  })

  it('a word in motion, a fault or an unreadable slice is no edge for either choice', () => {
    for (const ev of [
      word('unlocking'),
      word('locking'),
      word('jammed'),
      word('odd'),
      lock(null),
    ]) {
      expect(judge(opened, ev).failedCondition).toBe('sensorTransition')
      expect(judge(locked, ev).failedCondition).toBe('sensorTransition')
    }
  })

  it('a rule that names no edge hears every word, as before', () => {
    for (const state of ['unlocked', 'locked', 'unlocking', 'locking', 'jammed']) {
      expect(judge(every, word(state)).matched, state).toBe(true)
    }
  })

  it('the second edge of one opening is refused, and a rule that names no edge still hears it', () => {
    const second = subjectFromSensorEvent(word('unlocked'), undefined, undefined, {
      repeated: true,
    })
    expect(second.sensorState).toBe('unlocked')
    expect(evaluateRule(opened, second).failedCondition).toBe('sensorTransition')
    expect(evaluateRule(every, second).matched).toBe(true)
  })

  it('the capture gate asks the same question', () => {
    expect(deviceEventRuleMayFireOnKind(opened, 'lock', true)).toBe(true)
    expect(deviceEventRuleMayFireOnKind(opened, 'lock', 'neither')).toBe(false)
    expect(deviceEventRuleMayFireOnKind(every, 'lock', 'neither')).toBe(true)
  })

  it('locking is an ordinary match for the rule actions, a sensor clearing is not', () => {
    expect(isTriggerOffSubject(subjectFromSensorEvent(word('locked')))).toBe(false)
    expect(isTriggerOffSubject(subjectFromSensorEvent(DRY))).toBe(true)
  })
})
