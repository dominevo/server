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
    case 'text':
      return field.maxLength !== undefined &&
        typeof value === 'string' &&
        value.length > field.maxLength
        ? { code: 'too-long', limit: field.maxLength }
        : null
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

/** Errors by field key, for the given keys of a flat field list (groups and sub-tabs are walked). */
export function validateKeys(
  fields: readonly ConfigField[],
  values: Readonly<Record<string, unknown>>,
  keys: readonly string[],
): Readonly<Record<string, FieldError>> {
  const wanted = new Set(keys)
  const out: Record<string, FieldError> = {}
  const visit = (list: readonly ConfigField[]): void => {
    for (const field of list) {
      if (field.type === 'group') visit(field.fields)
      else if (field.type === 'sub-tabs') field.tabs.forEach((tab) => visit(tab.fields))
      else if (wanted.has(field.key)) {
        const error = validateField(field, values[field.key])
        if (error !== null) out[field.key] = error
      }
    }
  }
  visit(fields)
  return out
}
