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
 * Two fields read the hub: an `instance-select` links another instance of a function cap, and a `select`
 * with `discoverOptions` is filled by device discovery once the fields it depends on are filled (until
 * then, or when the hub refuses the discovery, it stays a free-text input).
 */
import { z } from 'zod'
import {
  personKeysOfKind,
  personMayCreateNotifier,
  secretsToRetype,
  TargetKindSchema,
} from '@dominevo/types/client'
import type { NcTargetInstance } from './nc-model.js'

export type NcTargetKind = z.infer<typeof TargetKindSchema>
export const NcTargetKindsAnswerSchema = z.object({ kinds: z.array(TargetKindSchema) })

/** What the form helpers read of a kind: its config schema tree, and the keys that are the person's. */
export type NcSchemaSource = Pick<NcTargetKind, 'configSchema'> & {
  /** Absent: every field. A field outside it is neither shown, asked for nor sent. */
  readonly keys?: ReadonlySet<string>
}

export type NcFormFieldType =
  | 'text'
  | 'password'
  | 'textarea'
  | 'number'
  | 'boolean'
  | 'select'
  | 'instance-select'

/** A select filled by `discoverTargets`: the kind asked about, and the fields that must be filled first. */
export interface NcDiscoverOptions {
  readonly kind: string
  readonly dependsOn: readonly string[]
}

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
  /** `instance-select` only: the function cap whose instances are listed. */
  readonly functionCap?: string
  /** `instance-select` only: narrows the list to one kind of that cap. */
  readonly instanceKind?: string
  /** `instance-select` only: the words of the empty choice of an optional link. */
  readonly noneLabel?: string
  /** A discovered `select` only. */
  readonly discover?: NcDiscoverOptions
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
    case 'instance-select':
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

function parseDiscover(raw: unknown): NcDiscoverOptions | undefined {
  if (!isRecord(raw)) return undefined
  const kind = asString(raw.kind)
  if (kind === undefined || kind === '' || !Array.isArray(raw.dependsOn)) return undefined
  const dependsOn = raw.dependsOn.filter((key): key is string => typeof key === 'string')
  return { kind, dependsOn }
}

function toField(raw: Record<string, unknown>): NcFormField | null {
  const key = asString(raw.key)
  if (key === undefined || key === '') return null
  const rawType = asString(raw.type)
  const type = mapType(rawType)
  if (type === null) return null
  const placeholder = asString(raw.placeholder)
  const link = type === 'instance-select'
  const functionCap = link ? asString(raw.functionCap) : undefined
  const instanceKind = link ? asString(raw.kind) : undefined
  const noneLabel = link ? asString(raw.noneLabel) : undefined
  const discover = type === 'select' ? parseDiscover(raw.discoverOptions) : undefined
  return {
    key,
    label: asString(raw.label) ?? key,
    type,
    required: raw.required === true,
    secret: rawType === 'password',
    options: type === 'select' ? parseOptions(raw.options) : [],
    default: raw.default,
    ...(placeholder !== undefined ? { placeholder } : {}),
    ...(functionCap !== undefined ? { functionCap } : {}),
    ...(instanceKind !== undefined ? { instanceKind } : {}),
    ...(noneLabel !== undefined ? { noneLabel } : {}),
    ...(discover !== undefined ? { discover } : {}),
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

/** The fields of a form the person may fill. */
export function fieldsOf(source: NcSchemaSource): readonly NcFormField[] {
  const fields = parseConfigSchema(source.configSchema)
  const { keys } = source
  return keys === undefined ? fields : fields.filter((field) => keys.has(field.key))
}

/**
 * The keys a person may fill, for `NcSchemaSource.keys`. The hub decides and refuses the rest: a new
 * notifier follows what the kind declares, an existing one what the hub answered about it.
 */
export function formKeys(
  kind: Pick<NcTargetKind, 'person'>,
  target: Pick<NcTargetInstance, 'editable'> | null,
  isAdmin: boolean,
): ReadonlySet<string> | undefined {
  if (isAdmin) return undefined
  return target === null ? personKeysOfKind(kind.person) : new Set(target.editable ?? [])
}

/** The kinds this person may add; an administrator adds the others. */
export function kindsToAdd<K extends Pick<NcTargetKind, 'person'>>(
  kinds: readonly K[],
  isAdmin: boolean,
): readonly K[] {
  return isAdmin ? kinds : kinds.filter((kind) => personMayCreateNotifier(kind.person))
}

/**
 * The saved secrets a person must type again because they changed the account or the recipient: the
 * hub refuses the change without them (`secretsToRetype`, the same rule).
 */
export function secretsAgain(
  source: NcSchemaSource,
  policy: NcTargetKind['person'],
  target: Pick<NcTargetInstance, 'formValues'>,
  saved: NcConfigValues,
  values: NcConfigValues,
): readonly string[] {
  const fields = fieldsOf(source)
  const secrets = fields.filter((field) => field.secret).map((field) => field.key)
  return secretsToRetype(policy, {
    changed: fields
      .map((field) => field.key)
      .filter((key) =>
        secrets.includes(key)
          ? !isEmpty(values[key])
          : String(values[key] ?? '') !== String(saved[key] ?? ''),
      ),
    storedSecrets: secrets.filter((key) => !isEmpty(target.formValues[key])),
    typedSecrets: secrets.filter((key) => !isEmpty(values[key])),
  })
}

/** What an administrator set on a notifier and the person is not shown, by the names of the form. */
export function hiddenLabels(
  kind: NcSchemaSource,
  target: Pick<NcTargetInstance, 'hidden'>,
): readonly string[] {
  const labels = new Map(parseConfigSchema(kind.configSchema).map((f) => [f.key, f.label]))
  return (target.hidden ?? []).map((key) => labels.get(key) ?? key)
}

function initialValue(field: NcFormField): unknown {
  switch (field.type) {
    case 'boolean':
      return typeof field.default === 'boolean' ? field.default : false
    case 'instance-select':
      return ''
    case 'select':
      if (typeof field.default === 'string') return field.default
      // A discovered pick is never pre-selected.
      if (field.discover !== undefined) return ''
      return field.options[0]?.value ?? ''
    case 'number':
      return typeof field.default === 'number' ? String(field.default) : ''
    default:
      return typeof field.default === 'string' ? field.default : ''
  }
}

/** A default for every declared field: the values of a new target. */
export function buildInitialConfig(kind: NcSchemaSource): NcConfigValues {
  const out: Record<string, unknown> = {}
  for (const field of fieldsOf(kind)) out[field.key] = initialValue(field)
  return out
}

/** The edit form's values from a stored config; every secret is blanked, its value never round-trips. */
export function configFromStored(
  kind: NcSchemaSource,
  stored: Readonly<Record<string, unknown>>,
): NcConfigValues {
  const out: Record<string, unknown> = {}
  for (const field of fieldsOf(kind)) {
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
  for (const field of fieldsOf(kind)) {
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
  for (const field of fieldsOf(kind)) {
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

function hasValue(value: unknown): boolean {
  return typeof value === 'string' ? value.trim() !== '' : !isEmpty(value)
}

/** True once every `dependsOn` field of a discovered select has a value: the only moment the hub is asked. */
export function discoverReady(field: NcFormField, values: NcConfigValues): boolean {
  return (
    field.discover !== undefined && field.discover.dependsOn.every((key) => hasValue(values[key]))
  )
}

/** The non-empty scalar form values: what `discoverTargets` is asked about. */
export function discoveryConfig(
  values: NcConfigValues,
): Readonly<Record<string, string | number | boolean>> {
  const config: Record<string, string | number | boolean> = {}
  for (const [key, value] of Object.entries(values)) {
    if (
      (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') &&
      hasValue(value)
    ) {
      config[key] = value
    }
  }
  return config
}

export const NcDiscoveredAnswerSchema = z.array(
  z.object({ suggestedName: z.string(), config: z.record(z.string(), z.unknown()) }),
)
export type NcDiscoveredCandidate = z.infer<typeof NcDiscoveredAnswerSchema>[number]

/** A candidate becomes an option: value = `config[key]`, label = `suggestedName`; blank and repeated values dropped. */
export function optionsFromCandidates(
  candidates: readonly NcDiscoveredCandidate[],
  key: string,
): readonly NcSelectOption[] {
  const seen = new Set<string>()
  const out: NcSelectOption[] = []
  for (const candidate of candidates) {
    const raw = candidate.config[key]
    if (typeof raw !== 'string' || raw === '' || seen.has(raw)) continue
    seen.add(raw)
    out.push({ value: raw, label: candidate.suggestedName })
  }
  return out
}
