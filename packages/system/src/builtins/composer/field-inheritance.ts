/**
 * What a new runtime takes over from the one it replaces.
 *
 * An edge field (`rose`) and a counter (`count`) are judged against what was
 * seen before. A new runtime that starts from nothing takes a press made while
 * it was being built as its first reading, and rings for nothing. So it takes
 * the previous runtime's last level, count and stamp, for the fields whose
 * reads and expression did not change. The previous runtime is stopped by then:
 * one writer at a time, and a press that went on and off again between the two
 * is lost.
 *
 * - A source that was down is still a baseline, never a press (D716).
 * - The stamp is the one the previous runtime answered, not the one restored
 *   for the new runtime, so a restored stamp does not ring.
 */
import {
  type CompositionFieldPlan,
  cloneStatefulExpressionMemory,
  disarmRoseMemory,
  expressionContainsBuiltinCall,
} from '@dominevo/types'
import { wasDown } from './composition-evaluation.js'
import { currentOutput, type FieldRecord } from './field-record.js'

function carriesMemory(plan: CompositionFieldPlan): boolean {
  return (
    plan.source.kind === 'expression' &&
    (expressionContainsBuiltinCall(plan.source.expr, 'rose') ||
      expressionContainsBuiltinCall(plan.source.expr, 'count'))
  )
}

function sameDerivation(a: CompositionFieldPlan, b: CompositionFieldPlan): boolean {
  return (
    JSON.stringify([a.source, a.reads]) === JSON.stringify([b.source, b.reads]) && a.kind === b.kind
  )
}

function inherit(fresh: FieldRecord, previous: FieldRecord): FieldRecord {
  const memory = cloneStatefulExpressionMemory(previous.expressionMemory)
  const down = wasDown(previous.outcome)
  if (down) disarmRoseMemory(memory)
  // Never answered: there is nothing to take but the down state.
  if (memory.calls.size === 0) return down ? { ...fresh, expressionMemory: memory } : fresh
  // A stamp the previous runtime could not read is not one to hand on.
  if (previous.pulseHold) return { ...fresh, expressionMemory: memory }
  return {
    ...fresh,
    expressionMemory: memory,
    initial: currentOutput(previous),
    eventHighWater: previous.eventHighWater,
    pulseHold: false,
  }
}

export function inheritFieldMemory(
  fresh: ReadonlyMap<string, FieldRecord>,
  previous: ReadonlyMap<string, FieldRecord>,
): ReadonlyMap<string, FieldRecord> {
  return new Map(
    [...fresh].map(([key, record]) => {
      const before = previous.get(key)
      const taken =
        before !== undefined &&
        carriesMemory(record.plan) &&
        sameDerivation(before.plan, record.plan)
          ? inherit(record, before)
          : record
      return [key, taken] as const
    }),
  )
}
