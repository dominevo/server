/**
 * The settings an addon declares for its widget, read before a form is drawn from them. They come
 * from outside, so nothing is taken for granted: a schema that cannot be read leaves the widget
 * without settings and says why.
 */
import type { ConfigField, ConfigUISchema } from '@dominevo/types'

/**
 * The fields a dashboard draws: those that hold a plain value anybody may set. A secret is not one
 * of them, because a dashboard is stored in clear and shared; nor is a field that acts on an addon
 * or reads what only an administrator may.
 */
const VALUE_FIELDS: ReadonlySet<string> = new Set<ConfigField['type']>([
  'text',
  'textarea',
  'number',
  'slider',
  'boolean',
  'select',
  'multiselect',
  'tags',
  'color',
  'icon',
  'timezone',
  'datetime',
  'duration',
  'time-window',
  'info',
])
const WITH_OPTIONS: ReadonlySet<string> = new Set<ConfigField['type']>(['select', 'multiselect'])

/** Deeper than any form is; a schema that contains itself ends here. */
const MAX_DEPTH = 6

export type AddonSettings =
  | { readonly status: 'none' }
  | { readonly status: 'ok'; readonly schema: ConfigUISchema }
  | { readonly status: 'unreadable'; readonly reason: string }

const at = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined

const isName = (value: unknown): value is string => typeof value === 'string' && value !== ''

/** The first problem among `items`, or that they are no list at all. */
function firstProblem(
  items: unknown,
  what: string,
  problemOf: (item: unknown) => string | null,
): string | null {
  if (!Array.isArray(items)) return `${what} is not a list` // i18n-ignore: for the console
  for (const item of items) {
    const problem = problemOf(item)
    if (problem !== null) return problem
  }
  return null
}

const optionProblem = (option: unknown): string | null =>
  typeof at(option, 'value') === 'string' && typeof at(option, 'label') === 'string'
    ? null
    : 'an option has no value or no label' // i18n-ignore: for the console

function fieldProblem(field: unknown, depth: number): string | null {
  const type = at(field, 'type')
  const key = at(field, 'key')
  if (!isName(type)) return 'a field has no type' // i18n-ignore: for the console
  if (!isName(key)) return `a field "${type}" has no key` // i18n-ignore: for the console
  if (type === 'separator') return null
  if (typeof at(field, 'label') !== 'string') return `the field "${key}" has no label` // i18n-ignore: for the console
  if (depth > MAX_DEPTH) return `the field "${key}" is nested too deep` // i18n-ignore: for the console
  const nested = (fields: unknown): string | null =>
    firstProblem(fields, `the content of "${key}"`, (one) => fieldProblem(one, depth + 1))
  if (type === 'group') return nested(at(field, 'fields'))
  if (type === 'sub-tabs') {
    return firstProblem(
      at(field, 'tabs'),
      `the content of "${key}"`,
      (tab) =>
        isName(at(tab, 'id')) && typeof at(tab, 'label') === 'string'
          ? nested(at(tab, 'fields'))
          : `a tab of "${key}" has no id or no label`, // i18n-ignore: for the console
    )
  }
  if (!VALUE_FIELDS.has(type)) return `a dashboard does not draw the field type "${type}"` // i18n-ignore: for the console
  return WITH_OPTIONS.has(type)
    ? firstProblem(at(field, 'options'), `the options of "${key}"`, optionProblem)
    : null
}

const schemaProblem = (raw: unknown): string | null =>
  firstProblem(
    at(raw, 'sections'),
    'the list of sections',
    (section) =>
      isName(at(section, 'id')) && typeof at(section, 'title') === 'string'
        ? firstProblem(at(section, 'fields'), 'the content of a section', (one) =>
            fieldProblem(one, 0),
          )
        : 'a section has no id or no title', // i18n-ignore: for the console
  )

const isReadable = (raw: unknown): raw is ConfigUISchema => schemaProblem(raw) === null

const fieldsUnder = (field: unknown): readonly unknown[] => {
  const tabs = at(field, 'tabs')
  const groups = [
    at(field, 'fields'),
    ...(Array.isArray(tabs) ? tabs : []).map((tab) => at(tab, 'fields')),
  ]
  return groups.flatMap((fields) => (Array.isArray(fields) ? fields : []))
}

/** Whether the form of the addon has a field of this key: that setting is the addon's to draw. */
export function asksFor(settings: AddonSettings, key: string): boolean {
  if (settings.status !== 'ok') return false
  const has = (field: unknown): boolean => at(field, 'key') === key || fieldsUnder(field).some(has)
  return settings.schema.sections.some(({ fields }) => fields.some(has))
}

export function readAddonSettings(raw: unknown): AddonSettings {
  if (raw === undefined) return { status: 'none' }
  if (!isReadable(raw)) return { status: 'unreadable', reason: schemaProblem(raw) ?? '' }
  return raw.sections.some(({ fields }) => fields.length > 0)
    ? { status: 'ok', schema: raw }
    : { status: 'none' }
}
