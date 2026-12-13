/**
 * Field validation, shared by both platforms: a widget shows the error, and
 * Save is blocked while any pending edit has one. Platform-free.
 */
import { isSecretClear, type ConfigField } from '@dominevo/types'
import { traitsOf } from './field-kinds'

export type FieldErrorCode =
  | 'required'
  | 'not-a-number'
  | 'below-min'
  | 'above-max'
  | 'not-in-options'
  | 'too-long'
  | 'pattern-mismatch'

export interface FieldError {
  readonly code: FieldErrorCode
  /** The bound that was crossed, for `below-min` / `above-max` / `too-long`. */
  readonly limit?: number
}

function isEmpty(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return true
  if (isSecretClear(value)) return true
  return Array.isArray(value) && value.length === 0
}

function validateNumber(value: unknown, min?: number, max?: number): FieldError | null {
  if (typeof value !== 'number' || Number.isNaN(value)) return { code: 'not-a-number' }
  if (min !== undefined && value < min) return { code: 'below-min', limit: min }
  if (max !== undefined && value > max) return { code: 'above-max', limit: max }
  return null
}

function optionValues(field: ConfigField): ReadonlySet<string> | null {
  if (field.type !== 'select' && field.type !== 'multiselect') return null
  if (field.optionsFrom !== undefined || field.options.length === 0) return null
  return new Set(field.options.map((o) => o.value))
}

/** A pattern that does not compile is the schema author's bug, not the operator's: it never blocks. */
function matchesPattern(pattern: string, value: string): boolean {
  try {
    return new RegExp(pattern).test(value)
  } catch {
    return true
  }
}

/** The error of one value against its field, or `null` when it is fine. */
export function validateField(field: ConfigField, value: unknown): FieldError | null {
  const traits = traitsOf(field)
  if (!traits.valueBearing || !traits.editable) return null
  if (isEmpty(value))
    return 'required' in field && field.required === true ? { code: 'required' } : null
  switch (field.type) {
    case 'number':
      return validateNumber(value, field.min, field.max)
    case 'slider':
      return validateNumber(value, field.min, field.max)
    case 'text': {
      if (typeof value !== 'string') return null
      if (field.maxLength !== undefined && value.length > field.maxLength) {
        return { code: 'too-long', limit: field.maxLength }
      }
      return field.pattern !== undefined && !matchesPattern(field.pattern, value)
        ? { code: 'pattern-mismatch' }
        : null
    }
    case 'select': {
      const allowed = optionValues(field)
      return allowed !== null && typeof value === 'string' && !allowed.has(value)
        ? { code: 'not-in-options' }
        : null
    }
    case 'multiselect': {
      const allowed = optionValues(field)
      if (allowed === null || field.creatable === true || !Array.isArray(value)) return null
      return value.some((v) => typeof v !== 'string' || !allowed.has(v))
        ? { code: 'not-in-options' }
        : null
    }
    default:
      return null
  }
}

/**
 * Whether an error stops Save. Only a rule the schema itself declares blocks:
 * `required`, `min`/`max`, `maxLength`, `pattern`. A number that is not a number
 * blocks only where a bound was declared, and a value outside a static option
 * list is shown but never blocks (the stored value may predate the list).
 */
export function blocksSave(field: ConfigField, error: FieldError): boolean {
  switch (error.code) {
    case 'required':
    case 'below-min':
    case 'above-max':
    case 'too-long':
    case 'pattern-mismatch':
      return true
    case 'not-a-number':
      return (
        (field.type === 'number' || field.type === 'slider') &&
        (field.min !== undefined || field.max !== undefined)
      )
    case 'not-in-options':
      return false
  }
}

/** Errors by field key, for the given keys of a flat field list (groups and sub-tabs are walked). */
export function validateKeys(
  fields: readonly ConfigField[],
  values: Readonly<Record<string, unknown>>,
  keys: readonly string[],
  only: 'all' | 'blocking' = 'all',
): Readonly<Record<string, FieldError>> {
  const wanted = new Set(keys)
  const out: Record<string, FieldError> = {}
  const visit = (list: readonly ConfigField[]): void => {
    for (const field of list) {
      if (field.type === 'group') visit(field.fields)
      else if (field.type === 'sub-tabs') field.tabs.forEach((tab) => visit(tab.fields))
      else if (wanted.has(field.key)) {
        const error = validateField(field, values[field.key])
        if (error !== null && (only === 'all' || blocksSave(field, error))) out[field.key] = error
      }
    }
  }
  visit(fields)
  return out
}
