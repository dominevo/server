/**
 * native-fields — what a phone sheet can draw of a settings form, pure. The engine decides whether a
 * field is hidden, editable or read-only (`resolveField`); this file owns the rest of the app's side:
 * which kit field kind draws it, and how the text a kit field holds becomes the value the hub stores.
 *
 * A switch and a choice are host API 6 field kinds. An older host draws an unknown kind as free text,
 * so both carry a check of the typed text (`textProblem`): what is sent is always a boolean, or one
 * of the options.
 */
import type { ConfigFieldWithValue } from '@dominevo/types'
import type {
  FieldDisposition,
  FieldKindTraits,
  FieldWidgetRegistry,
} from '@dominevo/ui-library/headless'
import { FIELD_KIND_TRAITS } from '@dominevo/ui-library/headless'
import type { FormFieldOption, SecretChange } from '@dominevo/viewer-kit'
import { isSecretField } from './form-schema.js'

/** The kit field kinds that take an edit. */
export type InputWidget = 'text' | 'multiline' | 'number' | 'secret' | 'boolean' | 'select'
type NativeWidget = InputWidget | 'note' | 'container'

/** The field kinds the app has something to draw for; every other kind resolves to `unsupported`. */
export const NATIVE_FIELD_WIDGETS = {
  text: 'text',
  textarea: 'multiline',
  number: 'number',
  password: 'secret',
  boolean: 'boolean',
  select: 'select',
  info: 'note',
  group: 'container',
  'sub-tabs': 'container',
} satisfies FieldWidgetRegistry<NativeWidget>

/** How one field of the plan is drawn in a sheet. */
export type FieldDrawing =
  /** Not in the sheet, and nothing is missing: a hidden field, a divider, a button. */
  | { readonly kind: 'none' }
  /** Holds a value the sheet cannot edit or show: it is counted, never silently dropped. */
  | { readonly kind: 'leftOut' }
  | {
      readonly kind: 'input'
      readonly widget: InputWidget
      readonly options: readonly FormFieldOption[]
    }
  /** Shown, not editable: a field the form or the caller's role makes read-only. */
  | {
      readonly kind: 'readOnly'
      readonly widget: InputWidget
      readonly options: readonly FormFieldOption[]
    }
  /** The form's own explanatory text. */
  | { readonly kind: 'info'; readonly text: string }

const NONE: FieldDrawing = { kind: 'none' }
const LEFT_OUT: FieldDrawing = { kind: 'leftOut' }
const NO_OPTIONS: readonly FormFieldOption[] = []

/** A kind this build does not know is taken as holding a value: it is counted as left out. */
function holdsValue(type: string): boolean {
  const known: Readonly<Record<string, FieldKindTraits | undefined>> = FIELD_KIND_TRAITS
  const traits = known[type]
  return traits === undefined || traits.valueBearing
}

/**
 * The choices of a select the sheet can draw whole: every option a value of text, at least one, and
 * none of them fetched or derived. Anything else is `null`: the field is left out.
 */
export function closedChoices(field: ConfigFieldWithValue): readonly FormFieldOption[] | null {
  if (field.type !== 'select') return null
  if (
    field.optionsFrom !== undefined ||
    field.discoverOptions !== undefined ||
    field.dependsOn !== undefined
  )
    return null
  if (!Array.isArray(field.options) || field.options.length === 0) return null
  const choices: FormFieldOption[] = []
  for (const option of field.options) {
    const value: unknown = option?.value
    if (typeof value !== 'string') return null
    const label: unknown = option.label
    choices.push({ value, label: typeof label === 'string' ? label : value })
  }
  return choices
}

function inputWidget(field: ConfigFieldWithValue): InputWidget | null {
  if (isSecretField(field)) {
    return field.type === 'password' || field.type === 'text' || field.type === 'textarea'
      ? 'secret'
      : null
  }
  switch (field.type) {
    case 'text':
      return 'text'
    case 'textarea':
      // A JSON area holds an object the web form parses on save; a phone field holds text.
      return field.isJson === true ? null : 'multiline'
    case 'number':
      return 'number'
    case 'boolean':
      return 'boolean'
    case 'select':
      return closedChoices(field) === null ? null : 'select'
    default:
      return null
  }
}

/** The drawing of one field, from what the engine resolved for it. */
export function drawingOf(
  field: ConfigFieldWithValue,
  disposition: FieldDisposition,
): FieldDrawing {
  if (disposition.kind === 'hidden') return NONE
  if (field.type === 'group' || field.type === 'sub-tabs') return NONE
  if (disposition.kind === 'unsupported') return holdsValue(field.type) ? LEFT_OUT : NONE
  if (field.type === 'info') {
    return field.format === 'html' ? NONE : { kind: 'info', text: field.content }
  }
  // A field that stores a list of its kind has no phone field: one text is not a list.
  const widget = disposition.multiple ? null : inputWidget(field)
  if (widget === null) return LEFT_OUT
  const options = closedChoices(field) ?? NO_OPTIONS
  const locked = disposition.kind === 'readonly' || ('disabled' in field && field.disabled === true)
  return { kind: locked ? 'readOnly' : 'input', widget, options }
}

/** The text a switch holds in the sheet's values (the kit's `boolean` kind). */
export const BOOLEAN_ON = 'true'
export const BOOLEAN_OFF = 'false'

/** The write instruction that removes a stored secret (`isSecretClear` of `@dominevo/types`). */
export const SECRET_CLEAR = { $secretClear: true } as const

function plainText(value: unknown): string {
  if (typeof value === 'string') return value
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : ''
}

/**
 * A switch's text: on or off when there is a value, empty when there is none. An absent value is not
 * "off": a create that sent `false` for it would override the provider's own default.
 */
function switchText(value: unknown): string {
  if (value === true || value === BOOLEAN_ON) return BOOLEAN_ON
  return value === false || value === BOOLEAN_OFF ? BOOLEAN_OFF : ''
}

/** What a kit field shows for a value. A secret shows nothing: its value never arrives. */
export function textOf(widget: InputWidget, value: unknown): string {
  if (widget === 'secret') return ''
  return widget === 'boolean' ? switchText(value) : plainText(value)
}

function numberOf(text: string): number {
  return Number(text.trim().replace(',', '.'))
}

/**
 * The value a kit field's text stands for. An emptied number is `null` and an emptied choice the
 * empty text, as the web form sends them; an emptied switch is no value at all, so nothing is sent
 * and the hub keeps what it holds. A text that is not a number is `NaN`: `textProblem` refuses it.
 */
export function valueOf(widget: InputWidget, text: string): unknown {
  if (widget === 'number') return text.trim() === '' ? null : numberOf(text)
  if (widget !== 'boolean') return text
  if (text === BOOLEAN_ON) return true
  if (text === BOOLEAN_OFF) return false
  return text === '' ? undefined : text
}

/** The value a secret's edit stands for; leaving it alone (or typing nothing) is what the hub holds. */
export function secretValue(change: SecretChange | undefined, held: unknown): unknown {
  if (change === undefined || change.kind === 'keep') return held
  if (change.kind === 'clear') return SECRET_CLEAR
  // An empty replacement would be read by the hub as "keep": it is not a change.
  return change.value === '' ? held : change.value
}

/** A message key when a field's text cannot become a value, `null` when it can. */
export type TextProblem = 'notANumber' | 'notABoolean' | 'notAChoice'

/**
 * A host that knows the `boolean` and `select` kinds can only produce an acceptable text; a host
 * that draws them as free text cannot be trusted to. An empty text is "nothing chosen", and a choice
 * the form already showed (a stored value older than the option list) is not a typed one.
 */
export function textProblem(
  drawing: Extract<FieldDrawing, { kind: 'input' }>,
  text: string,
  shown: string,
): TextProblem | null {
  if (text.trim() === '') return null
  if (drawing.widget === 'number') return Number.isFinite(numberOf(text)) ? null : 'notANumber'
  if (drawing.widget === 'boolean') {
    return text === BOOLEAN_ON || text === BOOLEAN_OFF ? null : 'notABoolean'
  }
  if (drawing.widget !== 'select' || text === shown) return null
  return drawing.options.some((option) => option.value === text) ? null : 'notAChoice'
}
