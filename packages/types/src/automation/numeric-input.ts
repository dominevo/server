/**
 * A numeric step input that may be bound to a variable.
 *
 * Every plain-number field of a step (a wait's amount, a repeat's count, a
 * probe's port and timeouts …) accepts a literal number OR `{ $var: 'name' }`,
 * the same reference a command arg uses. The reference is resolved ONCE per
 * field, when the step runs, by {@link resolveNumericInput} — the only place a
 * bound number is read, checked and bounded. A literal passes through (its
 * bounds were checked when the step was saved); a reference must name a
 * variable holding a finite number inside the field's own bounds, else the
 * step fails with a message naming the field and the variable.
 */
import { z } from 'zod'

/** A variable name: letters, digits and `_`, not starting with a digit. */
export const NUMERIC_VAR_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/

export const NumericVarRefSchema = z
  .object({ $var: z.string().regex(NUMERIC_VAR_NAME_RE) })
  .strict()
export type NumericVarRef = z.infer<typeof NumericVarRefSchema>

/** The input a numeric step field takes: a literal number (bounded by `literal`) or a variable reference. */
export function numericInput<S extends z.ZodNumber>(literal: S) {
  return z.union([literal, NumericVarRefSchema])
}
export type NumericInput = number | NumericVarRef

export function isNumericVarRef(value: unknown): value is NumericVarRef {
  return NumericVarRefSchema.safeParse(value).success
}

/** What a field accepts once resolved; the bounds a bound variable is held to. */
export interface NumericRule {
  /** How the field reads in a message: `wait`, `repeat count`, `probe port`. */
  readonly label: string
  readonly min: number
  readonly max: number
  readonly integer: boolean
}

export const WAIT_UNITS = ['seconds', 'minutes', 'hours'] as const
export type WaitUnit = (typeof WAIT_UNITS)[number]
const WAIT_UNIT_SECONDS: Readonly<Record<WaitUnit, number>> = {
  seconds: 1,
  minutes: 60,
  hours: 3600,
}
export function waitUnitSeconds(unit: WaitUnit | undefined): number {
  return WAIT_UNIT_SECONDS[unit ?? 'seconds']
}

/** The most a field can hold: a literal as written, a bound field at its own bound. Used where a worst case is summed. */
export function numericCeiling(input: NumericInput, rule: NumericRule): number {
  return typeof input === 'number' ? input : rule.max
}

/** A bound field that could not be resolved; the step fails with this message. */
export class NumericInputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NumericInputError'
  }
}

/** The run's variable by name; `undefined` when nothing was set. */
export type NumericVarReader = (name: string) => unknown

export function resolveNumericInput(
  input: NumericInput,
  rule: NumericRule,
  read: NumericVarReader,
): number {
  if (typeof input === 'number') return input
  const value = read(input.$var)
  if (value === undefined) {
    throw new NumericInputError(`${rule.label}: the variable "${input.$var}" has no value`)
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new NumericInputError(
      `${rule.label}: the variable "${input.$var}" is not a finite number (${JSON.stringify(value)})`,
    )
  }
  if (rule.integer && !Number.isInteger(value)) {
    throw new NumericInputError(
      `${rule.label}: the variable "${input.$var}" must be a whole number (${String(value)})`,
    )
  }
  if (value < rule.min || value > rule.max) {
    throw new NumericInputError(
      `${rule.label}: the variable "${input.$var}" is ${String(value)}, outside ${String(rule.min)} to ${String(rule.max)}`,
    )
  }
  return value
}
