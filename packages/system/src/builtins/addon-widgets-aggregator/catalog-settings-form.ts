/**
 * The form of a widget as every signed-in person reads it (planning#1695).
 *
 * The form is built again from the parts a dashboard draws, so no stored value is in it:
 *
 * - no field keeps a `value`, and a key the field types do not declare is left out;
 * - a default is kept when it is a plain value or a list of them, and of an option only its value,
 *   its label and its description;
 * - a list that settings fill (`optionsFrom`, `suggestionsFrom`) is empty: the page fills it from
 *   the settings of the widget itself;
 * - of a secret field, and of a type a dashboard does not draw, only what names it is kept, so the
 *   page still says that it cannot draw it.
 */
import type {
  ConfigField,
  ConfigSection,
  ConfigTabDeclaration,
  ConfigUISchema,
} from '@dominevo/types'

/** The field types a dashboard draws (`dashboards/widgets/addon-settings.ts` in the admin UI). */
const PLAIN_TYPES = [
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
  'separator',
] as const satisfies readonly ConfigField['type'][]

type DrawnType = (typeof PLAIN_TYPES)[number] | 'group' | 'sub-tabs'
type KeysOfEach<T> = T extends unknown ? keyof T : never
type DrawnKey = KeysOfEach<Extract<ConfigField, { type: DrawnType }>>

type Json = Readonly<Record<string, unknown>>
type KeySet = Readonly<Record<string, true>>

/** Every key the drawn types declare. A new one does not compile until somebody decides on it here. */
const FIELD_KEYS = {
  type: true,
  key: true,
  label: true,
  labelKey: true,
  description: true,
  descriptionKey: true,
  required: true,
  disabled: true,
  placeholder: true,
  default: true,
  defaultByCountry: true,
  filledBySignIn: true,
  span: true,
  showWhen: true,
  omitFromSettings: true,
  secret: true,
  storage: true,
  modelApplicability: true,
  bindsToModel: true,
  immediate: true,
  requiresRestart: true,
  perNode: true,
  placement: true,
  readonlyField: true,
  source: true,
  writerCapName: true,
  writerAddonId: true,
  minRole: true,
  actions: true,
  multiple: true,
  maxLength: true,
  pattern: true,
  inputType: true,
  rows: true,
  isJson: true,
  min: true,
  max: true,
  step: true,
  unit: true,
  showValue: true,
  displayScale: true,
  nullable: true,
  nullLabel: true,
  showStepper: true,
  style: true,
  options: true,
  optionsFrom: true,
  dependsOn: true,
  discoverOptions: true,
  maxItems: true,
  creatable: true,
  createLabel: true,
  suggestions: true,
  suggestionsFrom: true,
  maxTags: true,
  swatches: true,
  storageUnit: true,
  units: true,
  fractional: true,
  presets: true,
  weekdays: true,
  content: true,
  contentKey: true,
  variant: true,
  format: true,
  defaultCollapsed: true,
  fields: true,
  tabs: true,
} as const satisfies Record<DrawnKey, true>

const NAMING_KEYS = { type: true, key: true, label: true, labelKey: true } as const
const SECTION_KEYS = {
  id: true,
  title: true,
  titleKey: true,
  description: true,
  descriptionKey: true,
  style: true,
  defaultCollapsed: true,
  columns: true,
  tab: true,
  location: true,
  order: true,
  immediate: true,
  app: true,
  fields: true,
} as const satisfies Record<keyof ConfigSection, true>
const OPTION_KEYS = { value: true, label: true, labelKey: true, description: true } as const
const TAB_KEYS = { id: true, label: true, icon: true, order: true } as const satisfies Record<
  keyof ConfigTabDeclaration,
  true
>
const SUB_TAB_KEYS = { id: true, label: true, icon: true, badge: true } as const

/** Deeper than any form is; a form that contains itself ends here. */
const MAX_DEPTH = 6

const DRAWN: ReadonlySet<unknown> = new Set(PLAIN_TYPES)

const isJson = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const only = (value: Json, keys: KeySet): Json =>
  Object.fromEntries(Object.entries(value).filter(([key]) => Object.hasOwn(keys, key)))

const isPlain = (value: unknown): boolean =>
  value === null || ['string', 'number', 'boolean'].includes(typeof value)

const isPlainDefault = (value: unknown): boolean =>
  Array.isArray(value) ? value.every(isPlain) : isPlain(value)

const entriesThat = (value: Json, keep: (one: unknown) => boolean): Json =>
  Object.fromEntries(Object.entries(value).filter(([, one]) => keep(one)))

/** The objects of a list; anything that is no list stays what it is not: a list the page refuses. */
const each = (items: unknown, read: (item: Json) => Json): readonly Json[] | undefined =>
  Array.isArray(items) ? items.filter(isJson).map(read) : undefined

/** The keys a drawn field keeps, each rebuilt where it can hold more than a dashboard draws. */
function drawnField(field: Json): Json {
  const { default: preset, defaultByCountry, options, ...kept } = only(field, FIELD_KEYS)
  return {
    ...kept,
    ...(preset !== undefined && isPlainDefault(preset) && { default: preset }),
    ...(isJson(defaultByCountry) && {
      defaultByCountry: entriesThat(defaultByCountry, isPlainDefault),
    }),
    ...(options !== undefined && {
      options: each(options, (option) => entriesThat(only(option, OPTION_KEYS), isPlain)),
    }),
  }
}

function fieldOf(field: Json, depth: number): Json {
  const { type } = field
  const named = only(field, NAMING_KEYS)
  if (field['secret'] === true) return { ...named, secret: true }
  if (depth > MAX_DEPTH) return named
  const fieldsOf = (fields: unknown) => each(fields, (one) => fieldOf(one, depth + 1))
  if (type === 'group') return { ...drawnField(field), fields: fieldsOf(field['fields']) }
  if (type === 'sub-tabs') {
    const tabs = each(field['tabs'], (tab) => ({
      ...only(tab, SUB_TAB_KEYS),
      fields: fieldsOf(tab['fields']),
    }))
    return { ...drawnField(field), tabs }
  }
  if (!DRAWN.has(type)) return named
  return {
    ...drawnField(field),
    ...(field['optionsFrom'] !== undefined && { options: [] }),
    ...(field['suggestionsFrom'] !== undefined && { suggestions: [] }),
  }
}

const hasSections = (form: Json): form is Json & ConfigUISchema => Array.isArray(form['sections'])

/** `undefined`: the widget declares no form, or one without a list of sections. */
export function catalogSettingsForm(raw: unknown): ConfigUISchema | undefined {
  if (!isJson(raw)) return undefined
  const tabs = each(raw['tabs'], (tab) => only(tab, TAB_KEYS))
  const form: Json = {
    ...(tabs !== undefined && { tabs }),
    sections: each(raw['sections'], (section) => ({
      ...only(section, SECTION_KEYS),
      fields: each(section['fields'], (field) => fieldOf(field, 0)),
    })),
  }
  return hasSections(form) ? form : undefined
}
