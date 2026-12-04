/**
 * nc-target-form — the pure half of the own-notifier editor. A target kind carries a `configSchema` tree
 * (typed `unknown` at this boundary, the hub owns the shape); these helpers narrow it into a flat list of
 * renderable fields, derive the initial values, validate the required ones and serialize the edited values
 * back into the config the hub stores. No React, no host module.
 *
 * Ownership is the hub's: the owner key is stamped by `nc-api` from the session, never read from a form
 * field, and `serializeConfig` emits only declared schema fields so no stray key can ride along. Secrets
 * follow the redaction contract: blanked on read, sent again only when re-typed.
 *
 * Not offered here: a field that links another instance (`instance-select`) and a select filled by device
 * discovery are not rendered; the hub keeps its stored value for them untouched.
 */
import { z } from 'zod'
import { TargetKindSchema } from '@dominevo/types/client'

export type NcTargetKind = z.infer<typeof TargetKindSchema>
export const NcTargetKindsAnswerSchema = z.object({ kinds: z.array(TargetKindSchema) })

/** What the form helpers read of a kind: its config schema tree. */
export type NcSchemaSource = Pick<NcTargetKind, 'configSchema'>

export type NcFormFieldType = 'text' | 'password' | 'textarea' | 'number' | 'boolean' | 'select'

export interface NcSelectOption {
  readonly value: string
  readonly label: string
}

export interface NcFormField {
  readonly key: string
  readonly label: string
  readonly type: NcFormFieldType
  readonly required: boolean
  /** A `password` field: masked, redacted on read, merge-on-write. */
  readonly secret: boolean
  readonly options: readonly NcSelectOption[]
  readonly default: unknown
  readonly placeholder?: string
}

export type NcConfigValues = Readonly<Record<string, unknown>>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function mapType(type: string | undefined): NcFormFieldType | null {
  switch (type) {
    case 'text':
    case 'password':
    case 'textarea':
    case 'number':
    case 'boolean':
    case 'select':
      return type
    case 'slider':
      return 'number'
    default:
      return null
  }
}

function parseOptions(options: unknown): readonly NcSelectOption[] {
  if (!Array.isArray(options)) return []
  const out: NcSelectOption[] = []
  for (const option of options) {
    if (!isRecord(option)) continue
    const raw = option.value
    if (typeof raw !== 'string' && typeof raw !== 'number') continue
    const value = String(raw)
    out.push({ value, label: asString(option.label) ?? value })
  }
  return out
}

function toField(raw: Record<string, unknown>): NcFormField | null {
  const key = asString(raw.key)
  if (key === undefined || key === '') return null
  // A select filled by discovery cannot be rendered here: it is dropped, not shown empty.
  if (isRecord(raw.discoverOptions)) return null
  const rawType = asString(raw.type)
  const type = mapType(rawType)
  if (type === null) return null
  const placeholder = asString(raw.placeholder)
  return {
    key,
    label: asString(raw.label) ?? key,
    type,
    required: raw.required === true,
    secret: rawType === 'password',
    options: type === 'select' ? parseOptions(raw.options) : [],
    default: raw.default,
    ...(placeholder !== undefined ? { placeholder } : {}),
  }
}

function walk(fields: unknown, out: NcFormField[]): void {
  if (!Array.isArray(fields)) return
  for (const raw of fields) {
    if (!isRecord(raw)) continue
    const type = asString(raw.type)
    if (type === 'group') {
      walk(raw.fields, out)
      continue
    }
    if (type === 'sub-tabs') {
      if (Array.isArray(raw.tabs))
        for (const tab of raw.tabs) if (isRecord(tab)) walk(tab.fields, out)
      continue
    }
    const field = toField(raw)
    if (field !== null) out.push(field)
  }
}

/** A kind's `configSchema` as a flat, ordered field list; a malformed schema yields `[]`, never throws. */
export function parseConfigSchema(schema: unknown): readonly NcFormField[] {
  if (!isRecord(schema) || !Array.isArray(schema.sections)) return []
  const out: NcFormField[] = []
  for (const section of schema.sections) if (isRecord(section)) walk(section.fields, out)
  return out
}

function initialValue(field: NcFormField): unknown {
  switch (field.type) {
    case 'boolean':
      return typeof field.default === 'boolean' ? field.default : false
    case 'select':
      return typeof field.default === 'string' ? field.default : (field.options[0]?.value ?? '')
    case 'number':
      return typeof field.default === 'number' ? String(field.default) : ''
    default:
      return typeof field.default === 'string' ? field.default : ''
  }
}

/** A default for every declared field: the values of a new target. */
export function buildInitialConfig(kind: NcSchemaSource): NcConfigValues {
  const out: Record<string, unknown> = {}
  for (const field of parseConfigSchema(kind.configSchema)) out[field.key] = initialValue(field)
  return out
}

/** The edit form's values from a stored config; every secret is blanked, its value never round-trips. */
export function configFromStored(
  kind: NcSchemaSource,
  stored: Readonly<Record<string, unknown>>,
): NcConfigValues {
  const out: Record<string, unknown> = {}
  for (const field of parseConfigSchema(kind.configSchema)) {
    const value = stored[field.key]
    if (field.secret) out[field.key] = ''
    else if (value === undefined || value === null) out[field.key] = initialValue(field)
    else if (field.type === 'boolean') out[field.key] = value === true
    else out[field.key] = typeof value === 'string' ? value : String(value)
  }
  return out
}

function isEmpty(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (typeof value === 'string' && value.trim() === '') ||
    (typeof value === 'number' && Number.isNaN(value))
  )
}

/** The keys of required fields still empty. A required secret is not missing when editing (blank keeps it). */
export function missingFields(
  kind: NcSchemaSource,
  values: NcConfigValues,
  editing: boolean,
): readonly string[] {
  const missing: string[] = []
  for (const field of parseConfigSchema(kind.configSchema)) {
    if (!field.required || field.type === 'boolean') continue
    if (field.secret && editing) continue
    if (isEmpty(values[field.key])) missing.push(field.key)
  }
  return missing
}

/** The config to store: booleans coerced, numbers parsed, an untouched secret omitted, only declared keys. */
export function serializeConfig(
  kind: NcSchemaSource,
  values: NcConfigValues,
): Readonly<Record<string, unknown>> {
  const out: Record<string, unknown> = {}
  for (const field of parseConfigSchema(kind.configSchema)) {
    const value = values[field.key]
    if (field.type === 'boolean') {
      out[field.key] = value === true
    } else if (field.secret) {
      if (!isEmpty(value)) out[field.key] = value
    } else if (field.type === 'number') {
      if (isEmpty(value)) continue
      const parsed = typeof value === 'number' ? value : Number(value)
      out[field.key] = Number.isNaN(parsed) ? value : parsed
    } else {
      out[field.key] = value
    }
  }
  return out
}
