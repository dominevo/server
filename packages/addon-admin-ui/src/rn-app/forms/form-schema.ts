/**
 * form-schema — a settings form as the hub serves it, at the app's wire boundary, pure. The shared
 * settings-form engine plans, validates and writes a `ConfigUISchemaWithValues`; this file only checks
 * that an answer has the frame the engine walks, and reads the values a form starts from.
 *
 * A secret never has a value here: the hub serves a view of it (set or not), and a value a form
 * carried inline by mistake is not read.
 */
import type { ConfigFieldWithValue, ConfigUISchemaWithValues } from '@dominevo/types'
import { isRecord, type JsonRecord, type Parser } from '../shared/parse.js'

export type FormValues = Readonly<Record<string, unknown>>

/** Field types that hold other fields, and the ones that are drawn without a key of their own. */
const CONTAINER_TYPES: ReadonlySet<string> = new Set(['group', 'sub-tabs'])
const KEYLESS_TYPES: ReadonlySet<string> = new Set(['separator', 'info'])

function childLists(raw: JsonRecord): readonly unknown[] | null {
  if (raw.type === 'group') return Array.isArray(raw.fields) ? [raw.fields] : null
  if (!Array.isArray(raw.tabs)) return null
  const lists: unknown[] = []
  for (const tab of raw.tabs) {
    if (!isRecord(tab) || !Array.isArray(tab.fields)) return null
    lists.push(tab.fields)
  }
  return lists
}

function isFieldFrame(raw: unknown): boolean {
  if (!isRecord(raw) || typeof raw.type !== 'string') return false
  if (CONTAINER_TYPES.has(raw.type)) {
    const lists = childLists(raw)
    return lists !== null && lists.every((list) => Array.isArray(list) && list.every(isFieldFrame))
  }
  return typeof raw.key === 'string' || KEYLESS_TYPES.has(raw.type)
}

/**
 * The type boundary: the frame is checked (sections with an id and a field list, every field a
 * typed record, containers walked), the contents of a field are the hub's contract.
 */
function isSettingsSchema(raw: unknown): raw is ConfigUISchemaWithValues {
  if (!isRecord(raw) || !Array.isArray(raw.sections)) return false
  return raw.sections.every(
    (section: unknown) =>
      isRecord(section) &&
      typeof section.id === 'string' &&
      Array.isArray(section.fields) &&
      section.fields.every(isFieldFrame),
  )
}

/** The form, or `null` when the answer is not a form at all. A form with no field is a form. */
export const parseSettingsSchema: Parser<ConfigUISchemaWithValues> = (raw) =>
  isSettingsSchema(raw) ? raw : null

function visitLeaves(
  fields: readonly ConfigFieldWithValue[],
  visit: (field: ConfigFieldWithValue) => void,
): void {
  for (const field of fields) {
    if (field.type === 'group') visitLeaves(field.fields, visit)
    else if (field.type === 'sub-tabs') field.tabs.forEach((tab) => visitLeaves(tab.fields, visit))
    else visit(field)
  }
}

/** Every field that is not a container, groups and sub-tabs walked, in the order the form lists them. */
export function leafFields(schema: ConfigUISchemaWithValues): readonly ConfigFieldWithValue[] {
  const out: ConfigFieldWithValue[] = []
  for (const section of schema.sections) visitLeaves(section.fields, (field) => out.push(field))
  return out
}

/** A field whose stored value is a credential: a password, or anything the form marks `secret`. */
export function isSecretField(field: ConfigFieldWithValue): boolean {
  return field.type === 'password' || ('secret' in field && field.secret === true)
}

/** Whether the hub holds a value for a secret: its view says so. The value itself never arrives. */
export function secretIsSet(view: unknown): boolean {
  return isRecord(view) && view.set === true
}

function startValue(field: ConfigFieldWithValue, stored: FormValues): unknown {
  const inline: unknown = 'value' in field ? field.value : undefined
  const held = field.key in stored ? stored[field.key] : inline
  // Only the hub's view of a secret is carried, never a text.
  if (isSecretField(field)) return isRecord(held) ? held : undefined
  if (held !== undefined || field.key in stored) return held
  return 'default' in field ? field.default : undefined
}

/**
 * What every field of the form holds before any edit: the stored value, else what the form served
 * inline, else its default. A field the app does not draw is in it too, because another field's
 * `showWhen` may read it.
 */
export function startValues(schema: ConfigUISchemaWithValues, stored: FormValues): FormValues {
  const out: Record<string, unknown> = {}
  for (const field of leafFields(schema)) {
    if (typeof field.key !== 'string') continue
    const value = startValue(field, stored)
    if (value !== undefined) out[field.key] = value
  }
  return out
}
