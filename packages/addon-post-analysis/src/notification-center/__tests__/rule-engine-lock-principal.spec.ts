import { NcRuleInputSchema, type SensorEvent } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { evaluateRule, presentConditionIds, subjectFromSensorEvent } from '../rule-engine.js'

const LOCK = 5001
const CAMERA = 101
const AT = 1_700_000_000_000

const alice = { kind: 'lock-user', userRef: '3', name: 'Alice', method: 'pin', source: 'matter' }
const bob = { kind: 'lock-user', userRef: '4', name: 'Bob', method: 'rfid', source: 'matter' }

function unlock(principal: unknown, at = AT): SensorEvent {
  return {
    id: '9',
    deviceId: CAMERA,
    sourceDeviceId: LOCK,
    kind: 'lock',
    value: { state: 'unlocked', lastOperation: { operation: 'unlock', at, principal } },
    timestamp: AT,
  }
}

function rule(conditions: Record<string, unknown>) {
  return NcRuleInputSchema.parse({
    name: 'Door',
    delivery: 'device-event',
    targets: [{ targetId: 't' }],
    conditions: { sensorKinds: ['lock'], ...conditions },
  })
}

const judge = (r: ReturnType<typeof rule>, ev: SensorEvent) =>
  evaluateRule(r, subjectFromSensorEvent(ev))

describe('lockUsers', () => {
  const onlyAlice = rule({ lockUsers: [{ name: 'alice ' }] })

  it('fires for the named user and refuses another', () => {
    expect(judge(onlyAlice, unlock(alice)).matched).toBe(true)
    expect(judge(onlyAlice, unlock(bob)).failedCondition).toBe('lockUsers')
  })

  it('fails closed when the lock named nobody, or only a stale operation', () => {
    expect(judge(onlyAlice, unlock(null)).failedCondition).toBe('lockUsers')
    expect(judge(onlyAlice, unlock(alice, AT - 60_000)).failedCondition).toBe('lockUsers')
  })
})

describe('lockMethods', () => {
  it('filters on the method and reads nobody as unknown', () => {
    const pinOnly = rule({ lockMethods: ['pin'] })
    expect(judge(pinOnly, unlock(alice)).matched).toBe(true)
    expect(judge(pinOnly, unlock(bob)).failedCondition).toBe('lockMethods')
    expect(judge(pinOnly, unlock(null)).failedCondition).toBe('lockMethods')
    expect(judge(rule({ lockMethods: ['unknown'] }), unlock(null)).matched).toBe(true)
  })
})

describe('a subject that is not a lock', () => {
  const contact: SensorEvent = {
    id: '10',
    deviceId: CAMERA,
    sourceDeviceId: 6001,
    kind: 'contact',
    value: { entryOpen: true },
    timestamp: AT,
  }
  const anyKind = (conditions: Record<string, unknown>) =>
    NcRuleInputSchema.parse({
      name: 'Door',
      delivery: 'device-event',
      targets: [{ targetId: 't' }],
      conditions,
    })

  it('never passes a rule that asks who operated a lock', () => {
    expect(judge(anyKind({ lockUsers: [{ name: 'Alice' }] }), contact).failedCondition).toBe(
      'lockUsers',
    )
    expect(judge(anyKind({ lockMethods: ['pin'] }), contact).failedCondition).toBe('lockMethods')
  })
})

describe('the why-did-it-fire list', () => {
  it('names both conditions', () => {
    const ids = presentConditionIds(
      rule({ lockUsers: [{ name: 'Alice' }], lockMethods: ['pin'] }).conditions,
    )
    expect(ids).toEqual(expect.arrayContaining(['lockUsers', 'lockMethods']))
  })
})
