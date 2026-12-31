import {
  type CompositionFieldPlan,
  createStatefulExpressionMemory,
  type FieldOutcome,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { inheritFieldMemory } from '../field-inheritance.js'
import type { FieldRecord } from '../field-record.js'

function plan(expr: string): CompositionFieldPlan {
  return {
    cap: 'doorbell',
    path: 'lastPressedAt',
    featureIndex: 0,
    kind: 'number',
    nullable: true,
    source: { kind: 'expression', expr, bindings: {} },
    reads: [],
    role: 'derived',
    required: false,
    unavailable: 'null',
  }
}

const EDGE = 'rose(active, changedAt)'

function record(over: Partial<FieldRecord> = {}): FieldRecord {
  return {
    plan: plan(EDGE),
    outcome: null,
    initial: 500,
    hasWritten: false,
    written: undefined,
    expressionMemory: createStatefulExpressionMemory(),
    eventHighWater: 500,
    pulseHold: false,
    ...over,
  }
}

function seen(over: Partial<FieldRecord> = {}): FieldRecord {
  const memory = createStatefulExpressionMemory()
  memory.calls.set('doorbell.lastPressedAt', { kind: 'rose', priorLevel: false })
  return record({ expressionMemory: memory, hasWritten: true, written: 100, ...over })
}

const DOWN: FieldOutcome = { state: 'unavailable', value: null, reason: 'down', fatal: false }

function inherit(fresh: FieldRecord, previous: FieldRecord): FieldRecord {
  const taken = inheritFieldMemory(new Map([['k', fresh]]), new Map([['k', previous]])).get('k')
  if (taken === undefined) throw new Error('no record')
  return taken
}

describe('planning#1763: what a new runtime takes over', () => {
  it('takes the level and the stamp of the old runtime over the restored one', () => {
    const taken = inherit(record(), seen({ eventHighWater: 100 }))

    expect([taken.initial, taken.eventHighWater]).toEqual([100, 100])
    expect(taken.expressionMemory.calls.size).toBe(1)
    expect(taken.expressionMemory.disarmRoseNext).toBe(false)
  })

  it('takes nothing when the expression changed', () => {
    const fresh = record({ plan: plan('rose(other, changedAt)') })

    expect(inherit(fresh, seen())).toBe(fresh)
  })

  it('takes nothing for a field with no edge and no count', () => {
    const fresh = record({ plan: plan('active') })

    expect(inherit(fresh, seen({ plan: plan('active') }))).toBe(fresh)
  })

  it('a source that was down is still a baseline (D716)', () => {
    expect(inherit(record(), seen({ outcome: DOWN })).expressionMemory.disarmRoseNext).toBe(true)
    expect(inherit(record(), record({ outcome: DOWN })).expressionMemory.disarmRoseNext).toBe(true)
  })

  it('keeps the new stamp when the old runtime could not read its own', () => {
    const taken = inherit(record(), seen({ pulseHold: true }))

    expect([taken.initial, taken.eventHighWater]).toEqual([500, 500])
  })
})
