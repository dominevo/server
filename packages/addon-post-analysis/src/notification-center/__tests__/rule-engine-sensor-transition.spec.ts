import { type ActionStep, NcRuleInputSchema, type SensorEvent } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  deviceEventRuleMayFireOnKind,
  evaluateRule,
  isTriggerOffSubject,
  presentConditionIds,
  subjectFromSensorEvent,
} from '../rule-engine.js'
import type { ActionStepsOf } from '../snooze-exempt.js'
import { capAction, fakeActionStepsOf } from './fake-actions.js'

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

  it('opens on unlocked, not on the open door, and refuses the lock by name', () => {
    expect(judge(opened, word('unlocked')).matched).toBe(true)
    expect(judge(opened, word('door-open')).failedCondition).toBe('sensorTransition')
    expect(judge(opened, word('locked')).failedCondition).toBe('sensorTransition')
  })

  it('locks on locked only', () => {
    expect(judge(locked, word('locked')).matched).toBe(true)
    expect(judge(locked, word('unlocked')).failedCondition).toBe('sensorTransition')
  })

  it('an alarm rule still opens on the door: gated on an armed panel, or pulling it', () => {
    const PANEL = 900
    const armed = rule({
      sensorKinds: ['lock'],
      sensorTransition: 'raised',
      deviceState: { deviceId: PANEL, states: ['armed_night'] },
    })
    const pulls = {
      ...opened,
      actions: { onTrigger: [capAction(PANEL, 'alarm.trigger')], onTriggerOff: [] },
    }
    const door = subjectFromSensorEvent(word('door-open'))
    const whileArmed = () => ['armed_night']
    expect(evaluateRule(armed, door, whileArmed).matched).toBe(true)
    const catalog = { actionStepsOf: fakeActionStepsOf }
    expect(evaluateRule(pulls, door, whileArmed, undefined, undefined, catalog).matched).toBe(true)
    expect(evaluateRule(opened, door, whileArmed).failedCondition).toBe('sensorTransition')
    expect(deviceEventRuleMayFireOnKind(armed, 'lock', door)).toBe(true)
    expect(deviceEventRuleMayFireOnKind(opened, 'lock', door)).toBe(false)
  })

  describe('in doubt the door is heard: only a rule proven ordinary is silent', () => {
    const command = (actionId: string): ActionStep => ({
      kind: 'command',
      target: { kind: 'devices', ids: [900] },
      actionId,
    })
    const runs = (actionId: string): ActionStep => ({ kind: 'action', actionId })
    const catalog: Readonly<Record<string, readonly ActionStep[]>> = {
      light: [command('light.on')],
      pull: [command('alarm.trigger')],
      viaPull: [
        {
          kind: 'choose',
          branches: [
            { if: { kind: 'all', children: [] }, steps: [{ kind: 'action', actionId: 'pull' }] },
          ],
        },
      ],
      viaViaPull: [command('light.on'), runs('viaPull')],
      viaLight: [runs('light')],
      viaMissing: [runs('gone')],
      loop: [runs('loopBack')],
      loopBack: [runs('loop')],
      loopPull: [runs('loop'), runs('loopPull'), runs('pull')],
    }
    const hearsDoor = (onTrigger: readonly string[], actionStepsOf?: ActionStepsOf): boolean =>
      evaluateRule(
        { ...opened, actions: { onTrigger: [...onTrigger] } },
        subjectFromSensorEvent(word('door-open')),
        undefined,
        undefined,
        undefined,
        actionStepsOf === undefined ? {} : { actionStepsOf },
      ).matched
    const known: ActionStepsOf = (id) => catalog[id]

    it('an Action that reaches the trigger through other Actions, at any depth', () => {
      expect(hearsDoor(['viaPull'], known)).toBe(true)
      expect(hearsDoor(['light', 'viaViaPull'], known)).toBe(true)
      expect(hearsDoor(['loopPull'], known)).toBe(true)
    })

    it('an Action whose steps are not known, itself or one it runs', () => {
      expect(hearsDoor(['gone'], known)).toBe(true)
      expect(hearsDoor(['viaMissing'], known)).toBe(true)
      expect(hearsDoor(['light'], () => undefined)).toBe(true)
      expect(hearsDoor(['light'])).toBe(true)
    })

    const always = { kind: 'all' as const, children: [] }
    /** One step alone, at every depth an Action can hold it. */
    const depthsOf = (unread: string): [string, readonly ActionStep[]][] => {
      const step =
        unread === 'http-request'
          ? {
              kind: 'http-request' as const,
              method: 'POST' as const,
              url: 'http://192.0.2.1/',
              timeoutSeconds: 5,
            }
          : {
              kind: 'command' as const,
              target: { kind: 'devices' as const, ids: [900] },
              actionId: unread,
            }
      const branches = [{ if: always, steps: [step] }]
      // A parallel holds no HTTP request: the schema refuses it.
      const parallel: [string, readonly ActionStep[]][] =
        step.kind === 'command' ? [['parallel', [{ kind: 'parallel', steps: [step] }]]] : []
      return [
        ['top level', [command('light.on'), step]],
        ['choose', [{ kind: 'choose', branches }]],
        ['else', [{ kind: 'choose', branches: [{ if: always, steps: [] }], else: [step] }]],
        ...parallel,
        ['repeat', [{ kind: 'repeat', loop: { by: 'count', count: 2 }, steps: [step] }]],
      ]
    }
    const hearsDoorOf = (steps: readonly ActionStep[], through: boolean): boolean => {
      const stored: Readonly<Record<string, readonly ActionStep[]>> = {
        outer: [runs('middle')],
        middle: [runs('inner')],
        inner: steps,
      }
      return hearsDoor([through ? 'outer' : 'inner'], (id) => stored[id])
    }

    it.each([
      'http-request',
      'script.run',
      'haAutomation.trigger',
      'button.press',
    ])('an Action that starts something whose content is not in its steps: %s', (unread) => {
      for (const [where, steps] of depthsOf(unread)) {
        expect(hearsDoorOf(steps, false), where).toBe(true)
        expect(hearsDoorOf(steps, true), `${where}, through two Actions`).toBe(true)
      }
    })

    it.each([
      'script.stop',
      'haAutomation.enable',
      'haAutomation.disable',
      'switch.on',
    ])('a command that starts nothing of the kind leaves the rule ordinary: %s', (actionId) => {
      for (const [where, steps] of depthsOf(actionId)) {
        expect(hearsDoorOf(steps, false), where).toBe(false)
        expect(hearsDoorOf(steps, true), `${where}, through two Actions`).toBe(false)
      }
    })

    it('an Action known to the end that pulls nothing leaves the rule ordinary', () => {
      for (const ids of [['light'], ['viaLight'], ['loop'], []]) {
        expect(hearsDoor(ids, known), ids.join()).toBe(false)
      }
    })

    it.each([
      'arming',
      'pending',
      'triggered',
      'Armed_Away',
    ])('a rule gated on a panel that reads %s', (state) => {
      const gated = rule({
        sensorKinds: ['lock'],
        sensorTransition: 'raised',
        deviceState: { deviceId: 900, states: [state] },
      })
      const door = subjectFromSensorEvent(word('door-open'))
      expect(evaluateRule(gated, door, () => [state]).matched).toBe(true)
    })

    it('a gate on anything else does not make it one', () => {
      for (const state of ['disarmed', 'on']) {
        const gated = rule({
          sensorKinds: ['lock'],
          sensorTransition: 'raised',
          deviceState: { deviceId: 900, states: [state] },
        })
        const door = subjectFromSensorEvent(word('door-open'))
        expect(evaluateRule(gated, door, () => [state]).matched, state).toBe(false)
      }
    })
  })

  it('a bolt that moved behind the open door is heard only by the rules that name an edge', () => {
    const edge = { bolt: true, behindOpenDoor: true, repeated: true } as const
    const moved = subjectFromSensorEvent(word('unlocked'), undefined, undefined, edge)
    expect(evaluateRule(opened, moved).matched).toBe(true)
    expect(evaluateRule(every, moved).matched).toBe(false)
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
    expect(deviceEventRuleMayFireOnKind(opened, 'lock', { sensorRaised: true })).toBe(true)
    const still = { sensorRaised: 'neither' } as const
    expect(deviceEventRuleMayFireOnKind(opened, 'lock', still)).toBe(false)
    expect(deviceEventRuleMayFireOnKind(every, 'lock', still)).toBe(true)
  })

  it('locking is an ordinary match for the rule actions, a sensor clearing is not', () => {
    expect(isTriggerOffSubject(subjectFromSensorEvent(word('locked')))).toBe(false)
    expect(isTriggerOffSubject(subjectFromSensorEvent(DRY))).toBe(true)
  })
})
