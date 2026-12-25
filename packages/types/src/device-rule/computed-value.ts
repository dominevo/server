/**
 * One value worked out of several devices (planning#765). Pure.
 *
 * A reading that is missing is never taken for 0 (D393). A mean, a median, the lowest and the
 * highest are given over what answered, with how many did; a sum, a difference and a formula need
 * every member, because without one they would be a different, believable number.
 */
import { z } from 'zod'
import { getByPath } from '../device/path-util.js'
import { compileExpressionSafe } from '../expression/compile.js'
import type { ExpressionValue } from '../expression/ast.js'
import { isStatefulBuiltin } from '../expression/builtins.js'
import {
  evaluateExpressionSource,
  toExpressionValue,
  validateExpressionSource,
} from '../expression/expression-source.js'
import { MAX_EXPRESSION_SOURCE_LENGTH } from '../expression/limits.js'
import { evaluateAggregate } from '../composition/helpers/aggregate.js'
import { NonEmptyString, NonNegativeInt } from '../schema-parts.js'
import { readDeviceRule } from './device-rule.js'

export const COMPUTED_VALUE_BOUNDS = {
  /** One for each device a widget may name. */
  inputs: 32,
  nameLength: 32,
  pathLength: 200,
  unitLength: 16,
  decimals: 4,
  thresholds: 5,
} as const

export const COMPUTED_OPS = ['sum', 'mean', 'median', 'min', 'max', 'difference', 'formula'] as const
export const ComputedOpSchema = z.enum([...COMPUTED_OPS, 'count'])
export type ComputedOp = z.infer<typeof ComputedOpSchema>

const FieldName = NonEmptyString.max(COMPUTED_VALUE_BOUNDS.pathLength)
export const ComputedInputSchema = z.object({
  /** What a formula calls it. */
  name: NonEmptyString.max(COMPUTED_VALUE_BOUNDS.nameLength),
  /** `null` = the device was removed. Its place stays, or a sum would quietly become a smaller one. */
  deviceId: NonNegativeInt.nullable(),
  cap: FieldName,
  path: FieldName,
})
export type ComputedInput = z.infer<typeof ComputedInputSchema>

export const ComputedToneSchema = z.enum(['normal', 'warning', 'danger'])
export type ComputedTone = z.infer<typeof ComputedToneSchema>

export const ComputedThresholdSchema = z.object({ from: z.number(), tone: ComputedToneSchema })
export type ComputedThreshold = z.infer<typeof ComputedThresholdSchema>

const Shown = {
  /** What a formula gives has any unit; every other result only one its readings convert to. */
  unit: z.string().max(COMPUTED_VALUE_BOUNDS.unitLength).optional(),
  decimals: NonNegativeInt.max(COMPUTED_VALUE_BOUNDS.decimals).optional(),
  /** In the base unit, lowest first. */
  thresholds: z.array(ComputedThresholdSchema).max(COMPUTED_VALUE_BOUNDS.thresholds).optional(),
}
const Inputs = z.array(ComputedInputSchema).min(1).max(COMPUTED_VALUE_BOUNDS.inputs)

export const ComputedValueSchema = z.discriminatedUnion('op', [
  z.object({ op: z.enum(['sum', 'mean', 'median', 'min', 'max']), inputs: Inputs, ...Shown }),
  z.object({ op: z.literal('difference'), inputs: Inputs.length(2), ...Shown }),
  z.object({
    op: z.literal('formula'),
    inputs: Inputs,
    expr: NonEmptyString.max(MAX_EXPRESSION_SOURCE_LENGTH),
    ...Shown,
  }),
  /** How many devices a rule matches; the rule is judged by `readDeviceRule`. */
  z.object({ op: z.literal('count'), rule: z.unknown(), ...Shown }),
])
export type ComputedValueSpec = z.infer<typeof ComputedValueSchema>
export type ComputedOfInputs = Exclude<ComputedValueSpec, { op: 'count' }>

export type ComputedValueRead =
  | { readonly ok: true; readonly spec: ComputedValueSpec }
  | { readonly ok: false; readonly problem: string }

const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype'])

function inputsProblem(inputs: readonly ComputedInput[]): string | null {
  if (new Set(inputs.map(({ name }) => name)).size < inputs.length) {
    return 'two values have the same name'
  }
  const keys = inputs
    .filter(({ deviceId }) => deviceId !== null)
    .map(({ deviceId, cap, path }) => `${deviceId}|${cap}|${path}`)
  if (new Set(keys).size < keys.length) return 'the same value is used twice'
  return inputs.some(({ path }) => path.split('.').some((part) => FORBIDDEN.has(part)))
    ? 'a value names something that is not a reading'
    : null
}

/** The first thing wrong with a formula over these names, or `null`. */
export function computedFormulaProblem(expr: string, names: readonly string[]): string | null {
  const problem = validateExpressionSource({
    expr,
    bindings: Object.fromEntries(names.map((name) => [name, null])),
  })
  if (problem !== null) return problem
  const compiled = compileExpressionSafe(expr)
  if (!compiled.ok) return compiled.error
  // It is worked out from nothing at each look, so there is no "before" to remember.
  return usesMemory(compiled.parsed.ast) ? 'a formula here cannot remember what came before' : null
}

function usesMemory(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(usesMemory)
  if (typeof node !== 'object' || node === null) return false
  if ('callee' in node && typeof node.callee === 'string' && isStatefulBuiltin(node.callee)) {
    return true
  }
  return Object.values(node).some(usesMemory)
}

function specProblem(spec: ComputedValueSpec): string | null {
  const steps = spec.thresholds ?? []
  if (steps.some(({ from }, i) => i > 0 && from <= (steps[i - 1]?.from ?? from))) {
    return 'the thresholds are not in order'
  }
  if (spec.op === 'count') {
    const read = readDeviceRule(spec.rule)
    return read.ok ? null : read.problem
  }
  const problem = inputsProblem(spec.inputs)
  if (problem !== null || spec.op !== 'formula') return problem
  return computedFormulaProblem(
    spec.expr,
    spec.inputs.map(({ name }) => name),
  )
}

/** The value in what nobody has looked at yet, or what is wrong with it. */
export function readComputedValue(value: unknown): ComputedValueRead {
  const parsed = ComputedValueSchema.safeParse(value)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const at = issue?.path.map(String).join('.') ?? ''
    return {
      ok: false,
      problem: `the value is not one this hub can work out${at === '' ? '' : ` (${at})`}`,
    }
  }
  const problem = specProblem(parsed.data)
  return problem === null ? { ok: true, spec: parsed.data } : { ok: false, problem }
}

export function computedValueProblem(value: unknown): string | null {
  const read = readComputedValue(value)
  return read.ok ? null : read.problem
}

// ── Working out ─────────────────────────────────────────────────────────────

export interface ComputedInputRead {
  /** `null` = not read, for whatever reason: gone, offline, not visible, no value yet. */
  readonly value: ExpressionValue
}

/** `unread` = too much is missing; `formula` = everything is there and it still gives no number. */
export const ComputedReasonSchema = z.enum(['unread', 'formula'])
export type ComputedReason = z.infer<typeof ComputedReasonSchema>

export interface ComputedResult {
  readonly value: number | null
  /** How many of `total` it is made of. */
  readonly used: number
  readonly total: number
  readonly reason?: ComputedReason
}

/** The reading of one input in a state of its device. */
export function computedInputValue(slice: unknown, path: string): ExpressionValue {
  return toExpressionValue(getByPath(slice, path)) ?? null
}

/** `reads` follow the inputs of the spec, one each. `now` is for a formula that asks the time. */
export function computeValue(
  spec: ComputedOfInputs,
  reads: readonly ComputedInputRead[],
  now: number,
): ComputedResult {
  const total = spec.inputs.length
  const values = spec.inputs.map((_, i) => reads[i]?.value ?? null)
  if (spec.op === 'formula') {
    const used = values.filter((value) => value !== null).length
    if (used < total) return { value: null, used, total, reason: 'unread' }
    const scope = Object.fromEntries(spec.inputs.map(({ name }, i) => [name, values[i] ?? null]))
    const result = evaluateExpressionSource(spec.expr, scope, now)
    const value = result.ok ? result.value : null
    return typeof value === 'number' && Number.isFinite(value)
      ? { value, used, total }
      : { value: null, used, total, reason: 'formula' }
  }
  const numbers = values.filter((value) => typeof value === 'number' && Number.isFinite(value))
  const used = numbers.length
  if (spec.op === 'difference') {
    const [from, less] = values
    return typeof from === 'number' && typeof less === 'number'
      ? { value: from - less, used, total }
      : { value: null, used, total, reason: 'unread' }
  }
  const { op } = spec
  const outcome = evaluateAggregate({
    reducer: op,
    members: values.map((value) => (value === null ? { state: 'stale' } : { state: 'fresh', value })),
    publish: 'value',
    empty: 'null',
    complete: op === 'sum',
  })
  const value = outcome.kind === 'value' ? outcome.value : null
  return typeof value === 'number'
    ? { value, used, total }
    : { value: null, used, total, reason: 'unread' }
}

/** The answer of a rule as a number. Nobody could be read = no number, never 0. */
export function computeCount(answer: {
  readonly matched: number
  readonly checked: number
  readonly unread: number
}): ComputedResult {
  const { matched, checked, unread } = answer
  const used = checked - unread
  return checked > 0 && used === 0
    ? { value: null, used, total: checked, reason: 'unread' }
    : { value: matched, used, total: checked }
}

export function toneOf(
  value: number | null,
  thresholds: readonly ComputedThreshold[] | undefined,
): ComputedTone {
  if (value === null) return 'normal'
  return thresholds?.findLast(({ from }) => value >= from)?.tone ?? 'normal'
}
