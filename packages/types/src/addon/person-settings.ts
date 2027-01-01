/**
 * A person's own settings of an addon (D1350): the pure half of the hub's door.
 *
 * The addon declares the shape (`personSettingsSchema`); the hub holds the values, one row per
 * person and addon, and only what the person CHOSE. Everything here works on the form as it is
 * served (`unknown` fields: a forked addon answers over the wire), does no I/O and imports
 * nothing, so the hub, a spec and an app can share the one reading of a field.
 *
 * A value is checked against its field before it is stored, and again when it is read: a stored
 * key the schema no longer declares is ignored, and a stored value the field no longer accepts
 * reads as the default.
 */

/** The field types a person schema may hold a value for. Any other type is refused on a write. */
export const PERSON_FIELD_TYPES: readonly string[] = [
  'boolean',
  'number',
  'slider',
  'select',
  'multiselect',
  'text',
  'textarea',
  'color',
]

/** Why one key of a person's write is refused. */
export type PersonValueRefusal = 'unknown-key' | 'unsupported-field' | 'invalid-value'

/** One refused key of a write. Names the key, never the value. */
export interface PersonValueFinding {
  readonly key: string
  readonly reason: PersonValueRefusal
}

/** A form section as served, narrowed to what this module reads. */
export interface ServedSection {
  readonly [key: string]: unknown
  readonly fields: readonly unknown[]
}

/** A form as served, narrowed to what this module reads. */
export interface ServedForm {
  readonly [key: string]: unknown
  readonly sections: readonly ServedSection[]
}

type ServedField = Readonly<Record<string, unknown>>

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isServedSection(value: unknown): value is ServedSection {
  return isRecord(value) && Array.isArray(value['fields'])
}

/** The form narrowed for this module, or `null` when `raw` is not a settings form. */
export function servedFormOf(raw: unknown): ServedForm | null {
  if (!isRecord(raw)) return null
  const sections = raw['sections']
  if (!Array.isArray(sections)) return null
  return { ...raw, sections: sections.filter(isServedSection) }
}

/** The sections of `form` that name `appId` in `app`, in the order they are declared. */
export function appSectionsOf(form: ServedForm, appId: string): readonly ServedSection[] {
  return form.sections.filter((section) => section['app'] === appId)
}

function childFieldLists(field: ServedField): readonly (readonly unknown[])[] {
  const type = field['type']
  if (type === 'group') {
    const fields = field['fields']
    return Array.isArray(fields) ? [fields] : []
  }
  if (type === 'sub-tabs') {
    const tabs = field['tabs']
    if (!Array.isArray(tabs)) return []
    return tabs.flatMap((tab) => {
      const fields = isRecord(tab) ? tab['fields'] : undefined
      return Array.isArray(fields) ? [fields] : []
    })
  }
  return []
}

function isLayoutField(field: ServedField): boolean {
  return field['type'] === 'group' || field['type'] === 'sub-tabs'
}

function collectValueFields(fields: readonly unknown[], into: Map<string, ServedField>): void {
  for (const field of fields) {
    if (!isRecord(field)) continue
    if (isLayoutField(field)) {
      for (const list of childFieldLists(field)) collectValueFields(list, into)
      continue
    }
    const key = field['key']
    if (typeof key === 'string' && key !== '' && 'value' in field) into.set(key, field)
  }
}

/** The value-holding fields of `sections` by key, through groups and sub-tabs. */
export function personFieldsOf(
  sections: readonly ServedSection[],
): ReadonlyMap<string, ServedField> {
  const out = new Map<string, ServedField>()
  for (const section of sections) collectValueFields(section.fields, out)
  return out
}

function optionValuesOf(field: ServedField): readonly unknown[] {
  const options = field['options']
  if (!Array.isArray(options)) return []
  return options.map((option) => (isRecord(option) ? option['value'] : option))
}

function withinBounds(field: ServedField, value: number): boolean {
  const min = field['min']
  const max = field['max']
  if (typeof min === 'number' && value < min) return false
  return !(typeof max === 'number' && value > max)
}

function acceptsText(field: ServedField, value: unknown): boolean {
  if (typeof value !== 'string') return false
  const maxLength = field['maxLength']
  return !(typeof maxLength === 'number' && value.length > maxLength)
}

const COLOR_RE = /^#[0-9A-F]{6}$/

/**
 * Whether `field` accepts `value`: the type, the bounds and the options the schema declares.
 * `unsupported-field` for a type outside {@link PERSON_FIELD_TYPES}.
 */
export function personValueRefusalOf(
  field: ServedField,
  value: unknown,
): PersonValueRefusal | null {
  const type = field['type']
  if (typeof type !== 'string' || !PERSON_FIELD_TYPES.includes(type)) return 'unsupported-field'
  const ok = ((): boolean => {
    switch (type) {
      case 'boolean':
        return typeof value === 'boolean'
      case 'number':
        return typeof value === 'number' && Number.isFinite(value) && withinBounds(field, value)
      case 'slider':
        if (value === null) return field['nullable'] === true
        return typeof value === 'number' && Number.isFinite(value) && withinBounds(field, value)
      case 'select':
        return optionValuesOf(field).includes(value)
      case 'multiselect': {
        if (!Array.isArray(value)) return false
        const options = optionValuesOf(field)
        const maxItems = field['maxItems']
        if (typeof maxItems === 'number' && value.length > maxItems) return false
        return value.every((item) => options.includes(item))
      }
      case 'color':
        return typeof value === 'string' && COLOR_RE.test(value)
      default:
        return acceptsText(field, value)
    }
  })()
  return ok ? null : 'invalid-value'
}

/** Every key of `patch` the fields refuse, in the order of the patch. Empty: the write may be stored. */
export function personPatchFindings(
  fields: ReadonlyMap<string, ServedField>,
  patch: Readonly<Record<string, unknown>>,
): readonly PersonValueFinding[] {
  const findings: PersonValueFinding[] = []
  for (const [key, value] of Object.entries(patch)) {
    const field = fields.get(key)
    if (field === undefined) {
      findings.push({ key, reason: 'unknown-key' })
      continue
    }
    const reason = personValueRefusalOf(field, value)
    if (reason !== null) findings.push({ key, reason })
  }
  return findings
}

/**
 * What of `stored` still stands against `fields`: a key the schema no longer declares and a value
 * its field no longer accepts are left out, so each reads as the default.
 */
export function standingPersonValues(
  fields: ReadonlyMap<string, ServedField>,
  stored: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(stored)) {
    const field = fields.get(key)
    if (field !== undefined && personValueRefusalOf(field, value) === null) out[key] = value
  }
  return out
}

function withValuesIn(
  fields: readonly unknown[],
  values: Readonly<Record<string, unknown>>,
): unknown[] {
  return fields.map((field) => {
    if (!isRecord(field)) return field
    if (field['type'] === 'group') {
      const children = field['fields']
      return Array.isArray(children) ? { ...field, fields: withValuesIn(children, values) } : field
    }
    if (field['type'] === 'sub-tabs') {
      const tabs = field['tabs']
      if (!Array.isArray(tabs)) return field
      return {
        ...field,
        tabs: tabs.map((tab) => {
          const children = isRecord(tab) ? tab['fields'] : undefined
          return isRecord(tab) && Array.isArray(children)
            ? { ...tab, fields: withValuesIn(children, values) }
            : tab
        }),
      }
    }
    const key = field['key']
    return typeof key === 'string' && key in values ? { ...field, value: values[key] } : field
  })
}

/** `sections` with each chosen value in its field's `value`; a field with no choice keeps its default. */
export function sectionsWithPersonValues(
  sections: readonly ServedSection[],
  values: Readonly<Record<string, unknown>>,
): ServedSection[] {
  return sections.map((section) => ({ ...section, fields: withValuesIn(section.fields, values) }))
}
