import type { JsonSchemaDocument } from '@dominevo/types'

/**
 * What a model sent, without the arguments it left empty: many fill in every field they know of and
 * write `null` or "" for "not asked". Only for arguments that may be left out; a required one that
 * is empty stays, and is refused by name.
 */
export function withoutBlanks(input: unknown, schema: JsonSchemaDocument | null): unknown {
  if (input === null || input === undefined) return {}
  if (typeof input !== 'object' || Array.isArray(input)) return input
  const required: readonly unknown[] = Array.isArray(schema?.required) ? schema.required : []
  return Object.fromEntries(
    Object.entries(input).filter(
      ([name, value]) =>
        required.includes(name) ||
        (value !== null && !(typeof value === 'string' && value.trim() === '')),
    ),
  )
}
