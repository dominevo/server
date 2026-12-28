import { type NcRule, NcRuleInputSchema, type SensorEvent } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  cooldownKey,
  deviceEventRuleMayFireOnKind,
  evaluateRule,
  presentConditionIds,
  subjectFromSensorEvent,
  type NcRuleSubject,
} from '../rule-engine.js'

// planning#1145: a dwell rule fires ONLY on a dwell subject, and a dwell subject
// reaches ONLY dwell rules — a plain edge never fires it, a dwell never fires an edge rule.
const DOOR = 3223

function edge(raised: boolean): NcRuleSubject {
  const ev: SensorEvent = {
    id: '7',
    deviceId: DOOR,
    sourceDeviceId: DOOR,
    kind: 'contact',
    value: { contact: raised ? 'open' : 'closed', lastChangedAt: 900 },
    timestamp: 1000,
  }
  return subjectFromSensorEvent(ev)
}

function dwellSubject(phase: 'first' | 'repeat' | 'end', n = 0): NcRuleSubject {
  return {
    kind: 'device-event',
    recordId: `dwell:${DOOR}:900:${phase === 'end' ? 'end' : n}`,
    deviceId: DOOR,
    timestamp: 1_000_000,
    classNames: [],
    zones: [],
    source: 'sensor',
    sensorKind: 'contact',
    sensorDwell: { phase, state: 'raised', n, sinceMs: 900, heldMs: 600_000 },
  }
}

function rule(conditions: Record<string, unknown>): NcRule {
  return {
    ...NcRuleInputSchema.parse({
      name: 'Porta aperta',
      delivery: 'device-event',
      targets: [{ targetId: 't' }],
      conditions,
    }),
    id: 'r1',
  } as NcRule
}

const DWELL = { sensorKinds: ['contact'], sensorDwell: { state: 'raised', afterSec: 600 } }

describe('sensorDwell in the engine', () => {
  it('fires on a dwell subject of its kind', () => {
    expect(evaluateRule(rule(DWELL), dwellSubject('first')).matched).toBe(true)
    expect(evaluateRule(rule(DWELL), dwellSubject('end')).matched).toBe(true)
  })

  it('never fires on a plain edge, by name', () => {
    for (const raised of [true, false]) {
      const verdict = evaluateRule(rule(DWELL), edge(raised))
      expect(verdict.matched).toBe(false)
      expect(verdict.failedCondition).toBe('sensorDwell')
    }
  })

  it('a dwell subject never reaches a rule without sensorDwell', () => {
    const verdict = evaluateRule(rule({ sensorKinds: ['contact'] }), dwellSubject('first'))
    expect(verdict.matched).toBe(false)
    expect(verdict.failedCondition).toBe('sensorDwell')
  })

  it('still honours the other conditions (kind)', () => {
    const verdict = evaluateRule(
      rule({ sensorKinds: ['lock'], sensorDwell: DWELL.sensorDwell }),
      dwellSubject('first'),
    )
    expect(verdict.failedCondition).toBe('sensorKinds')
  })

  it('is named among the present condition ids', () => {
    expect(presentConditionIds(rule(DWELL).conditions)).toContain('sensorDwell')
  })

  it('the live-capture gate never asks a camera for a picture on behalf of a dwell rule', () => {
    expect(deviceEventRuleMayFireOnKind(rule(DWELL), 'contact', { sensorRaised: true })).toBe(false)
    expect(
      deviceEventRuleMayFireOnKind(rule({ sensorKinds: ['contact'] }), 'contact', {
        sensorRaised: true,
      }),
    ).toBe(true)
  })
})

describe('the cooldown does not eat the follow-up', () => {
  const scoped = rule({ ...DWELL })
  it('the held notice and the end notice have their own windows; repeats share the held one', () => {
    const held = cooldownKey(scoped, dwellSubject('first'))
    expect(cooldownKey(scoped, dwellSubject('end'))).not.toBe(held)
    expect(cooldownKey(scoped, dwellSubject('repeat', 1))).toBe(held)
    expect(cooldownKey(scoped, edge(true))).not.toBe(held)
  })
})
