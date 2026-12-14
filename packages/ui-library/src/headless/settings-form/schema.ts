/**
 * Walking a hydrated settings schema: leaf fields, their values and their
 * writers. Platform-free (no DOM).
 */
import type {
  ConfigFieldBase,
  ConfigFieldWithValue,
  ConfigUISchemaWithValues,
} from '@dominevo/types'

/**
 * Structural field variants in `ConfigFieldWithValue` that don't extend
 * `ConfigFieldBase` and have no value/writer metadata. Narrowing the
 * union by `type` lets us access base-typed fields without casts.
 */
type StructuralFieldType =
  | 'separator'
  | 'info'
  | 'button'
  | 'widget'
  | 'addon-action-button'
  | 'device-action-button'
  | 'account-sign-in'
  | 'secret-presence'

export function isStructuralField(
  field: ConfigFieldWithValue,
): field is Extract<ConfigFieldWithValue, { type: StructuralFieldType }> {
  return (
    field.type === 'separator' ||
    field.type === 'info' ||
    field.type === 'button' ||
    field.type === 'widget' ||
    field.type === 'addon-action-button' ||
    field.type === 'device-action-button' ||
    field.type === 'account-sign-in' ||
    field.type === 'secret-presence'
  )
}

export function fieldKey(field: ConfigFieldWithValue): string | null {
  // Every variant in `ConfigFieldWithValue` carries a `key` (structural
  // fields keep it for React-key purposes). Returning the key directly is
  // safe — no narrowing required.
  return field.key
}

export function fieldValue(field: ConfigFieldWithValue): unknown {
  if (isStructuralField(field)) return undefined
  return field.value
}

export function fieldMeta(field: ConfigFieldWithValue): ConfigFieldBase | null {
  if (isStructuralField(field)) return null
  return field
}

/**
 * Recursive walker — visits every leaf field reachable from a section,
 * descending into `'group'` (carries `fields`) and `'sub-tabs'` (carries
 * `tabs[].fields`). The hydrated value variants share the same shape as
 * the schema variants so the recursion is type-safe via narrowing.
 */
export function walkFields(
  fields: readonly ConfigFieldWithValue[],
  visit: (field: ConfigFieldWithValue) => void,
): void {
  for (const field of fields) {
    visit(field)
    if (field.type === 'group') {
      walkFields(field.fields, visit)
    } else if (field.type === 'sub-tabs') {
      for (const tab of field.tabs) {
        walkFields(tab.fields, visit)
      }
    }
  }
}

export function extractValues(schema: ConfigUISchemaWithValues | null): Record<string, unknown> {
  if (!schema) return {}
  const out: Record<string, unknown> = {}
  for (const section of schema.sections) {
    walkFields(section.fields, (field) => {
      const key = fieldKey(field)
      if (key !== null) out[key] = fieldValue(field)
    })
  }
  return out
}

export function findWriter(
  schema: ConfigUISchemaWithValues | null,
  targetKey: string,
): { readonly capName: string; readonly addonId: string } | null {
  if (!schema) return null
  let found: { readonly capName: string; readonly addonId: string } | null = null
  for (const section of schema.sections) {
    walkFields(section.fields, (field) => {
      if (found !== null) return
      if (fieldKey(field) !== targetKey) return
      const meta = fieldMeta(field)
      if (meta && meta.writerCapName && meta.writerAddonId) {
        found = { capName: meta.writerCapName, addonId: meta.writerAddonId }
      }
    })
    if (found !== null) break
  }
  return found
}

function isRecordLike(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The wire boundary: a hydrated schema that arrived as JSON (a hub answer, a
 * stored fixture). Checks the frame the engine walks — sections with an id and
 * a field list — and refuses anything else by name. Field contents are the
 * hub's contract (`ConfigField` crosses the cap boundary unchecked) and are not
 * re-validated here.
 */
export function parseHydratedSchema(json: unknown): ConfigUISchemaWithValues {
  if (!isRecordLike(json) || !Array.isArray(json['sections'])) {
    throw new Error('settings schema: `sections` is not a list')
  }
  for (const section of json['sections']) {
    if (
      !isRecordLike(section) ||
      typeof section['id'] !== 'string' ||
      !Array.isArray(section['fields'])
    ) {
      throw new Error('settings schema: a section has no id or no field list')
    }
  }
  return json as unknown as ConfigUISchemaWithValues
}
