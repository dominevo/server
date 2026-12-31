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

function isEdge(plan: CompositionFieldPlan): boolean {
  return (
    plan.source.kind === 'expression' && expressionContainsBuiltinCall(plan.source.expr, 'rose')
  )
}

function carriesMemory(plan: CompositionFieldPlan): boolean {
  return (
    isEdge(plan) ||
    (plan.source.kind === 'expression' && expressionContainsBuiltinCall(plan.source.expr, 'count'))
  )
}

function sameDerivation(a: CompositionFieldPlan, b: CompositionFieldPlan): boolean {
  return (
    JSON.stringify([a.source, a.reads]) === JSON.stringify([b.source, b.reads]) && a.kind === b.kind
  )
}

/** The newest answer the old runtime evaluated, written or not (an unseeded cap, the boot hold). */
function answered(record: FieldRecord): unknown {
  const value = record.outcome?.value
  return typeof value === 'number' ? value : currentOutput(record)
}

function inherit(fresh: FieldRecord, previous: FieldRecord): FieldRecord {
  const memory = cloneStatefulExpressionMemory(previous.expressionMemory)
  const down = wasDown(previous.outcome)
  if (down) {
    // The level seen before the outage says nothing about the one after it: a
    // switch turned on meanwhile and left on is a baseline, not a press.
    for (const [path, call] of memory.calls) {
      if (call.kind === 'rose') memory.calls.set(path, { kind: 'rose' })
    }
    disarmRoseMemory(memory)
  }
  // Never answered: there is nothing to take but the down state.
  if (memory.calls.size === 0) return down ? { ...fresh, expressionMemory: memory } : fresh
  // A stamp the previous runtime could not read is not one to hand on.
  if (previous.pulseHold) return { ...fresh, expressionMemory: memory }
  return {
    ...fresh,
    expressionMemory: memory,
    initial: answered(previous),
    eventHighWater: previous.eventHighWater,
    pulseHold: false,
  }
}

function sameField(a: CompositionFieldPlan, b: CompositionFieldPlan): boolean {
  return a.cap === b.cap && a.path === b.path && a.item?.key === b.item?.key && a.kind === b.kind
}

function latest(a: unknown, b: number | null): number | null {
  if (typeof a !== 'number' || !Number.isFinite(a)) return b
  return b === null ? a : Math.max(a, b)
}

/**
 * The new runtime's seeds were read while the old one could still write. What
 * the old one wrote is the newer answer of the field: a slower seed must not
 * make the new runtime publish an older one again (a `dwell` holds its previous
 * output, a lock included).
 */
function overlayWritten(fresh: FieldRecord, previous: FieldRecord): FieldRecord {
  if (!previous.hasWritten) return fresh
  // An edge whose reads changed may have a newer stamp from its new source.
  const value =
    isEdge(fresh.plan) && typeof fresh.initial === 'number'
      ? latest(previous.written, fresh.initial)
      : previous.written
  return {
    ...fresh,
    initial: value,
    eventHighWater: latest(value, fresh.eventHighWater),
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
      if (before === undefined || !sameField(before.plan, record.plan)) {
        return [key, record] as const
      }
      const written = overlayWritten(record, before)
      const taken =
        carriesMemory(record.plan) && sameDerivation(before.plan, record.plan)
          ? inherit(written, before)
          : written
      return [key, taken] as const
    }),
  )
}
