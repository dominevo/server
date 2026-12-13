/**
 * The values of an integration-instance form: what it starts from and the
 * patch an edit sends. Platform-free (no DOM).
 */
import type { ConfigUISchema } from '@dominevo/types'

export function valuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  const keys = new Set([...Object.keys(left), ...Object.keys(right)])
  for (const key of keys) {
    if (!valuesEqual(left[key], right[key])) return false
  }
  return true
}

/** The on/off switch is stored in the record body beside the form values; it is not a form field. */
const SWITCH_BODY_KEY = 'enabled'

/**
 * The values a record's form starts from: its `formValues` without the switch, which the record
 * body shares and only the row's On control writes (`setInstanceEnabled`). A form that has a
 * field of its own named like the switch keeps it.
 */
export function formStartValues(
  formValues: Readonly<Record<string, unknown>>,
  schema?: ConfigUISchema,
): Record<string, unknown> {
  const owned = schema?.sections.some((section) =>
    section.fields.some((field) => field.key === SWITCH_BODY_KEY),
  )
  if (owned === true) return { ...formValues }
  return Object.fromEntries(Object.entries(formValues).filter(([key]) => key !== SWITCH_BODY_KEY))
}

/**
 * The patch of an edit: only the keys that differ from the stored values. A secret left alone
 * still holds its stored view, so it is equal and omitted; a typed or cleared one differs.
 */
export function diffInstanceValues(
  stored: Readonly<Record<string, unknown>>,
  edited: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const patch: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(edited)) {
    if (value === undefined) continue
    if (!valuesEqual(stored[key], value)) patch[key] = value
  }
  return patch
}
