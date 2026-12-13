/**
 * instance-form-model — an instance form as the hub serves it (`integrationInstances.instanceFormSchema`)
 * read into the fields a phone sheet can draw, pure. The sheet draws text, long text, numbers,
 * secrets, switches and closed choices; every other input of the form is counted as `undrawn`, so a
 * screen can say what it leaves out instead of pretending the form is complete.
 *
 * A switch and a choice are host API 6 field kinds. An older host draws an unknown kind as free text,
 * so both carry a check of the typed text (`choiceProblem`): what is sent is always a boolean, or one
 * of the options.
 *
 * A secret never has a value here: the hub serves a view of it (set or not), and a save sends a typed
 * replacement, a clear instruction, or nothing at all.
 */
import { isRecord, num, str } from '../shared/parse.js'

export type DrawnKind = 'text' | 'multiline' | 'number' | 'secret' | 'boolean' | 'select'

/** One choice of a `select` field. */
export interface FieldChoice {
  readonly value: string
  readonly label: string
}

/** The text a switch holds in the sheet's values (the kit's `boolean` kind). */
export const BOOLEAN_ON = 'true'
export const BOOLEAN_OFF = 'false'

/** A sibling's value a field depends on to be shown. */
export interface FieldCondition {
  readonly field: string
  readonly equals?: unknown
  readonly notEquals?: unknown
  readonly in?: readonly unknown[]
  readonly notIn?: readonly unknown[]
}

export interface DrawnField {
  readonly key: string
  readonly label: string
  readonly kind: DrawnKind
  readonly required: boolean
  readonly placeholder: string | null
  readonly help: string | null
  readonly min: number | null
  readonly max: number | null
  /** The choices of a `select`; empty for every other kind. */
  readonly choices: readonly FieldChoice[]
  /** What the form shows before any edit: the served value, else the default. Never set for a secret. */
  readonly served: unknown
  readonly showWhen: FieldCondition | null
}

/** An input of the form the sheet cannot draw (a picker, a list, a choice fetched from the provider). */
export interface UndrawnField {
  readonly key: string
  readonly label: string
  readonly required: boolean
  readonly served: unknown
  readonly showWhen: FieldCondition | null
}

export interface InstanceForm {
  readonly fields: readonly DrawnField[]
  readonly undrawn: readonly UndrawnField[]
}

/** What a secret's edit is: the kit's `SecretChange`, restated so this file stays free of the host module. */
export type SecretEdit =
  | { readonly kind: 'keep' }
  | { readonly kind: 'set'; readonly value: string }
  | { readonly kind: 'clear' }

export type TextValues = Readonly<Record<string, string>>
export type SecretEdits = Readonly<Record<string, SecretEdit>>
export type StoredValues = Readonly<Record<string, unknown>>

/** The write instruction that removes a stored secret. */
export const SECRET_CLEAR = { $secretClear: true } as const

/** Field types that hold no value of their own: nothing to draw, nothing left out. */
const INERT_TYPES: ReadonlySet<string> = new Set([
  'separator',
  'info',
  'button',
  'qr-code',
  'probe',
  'addon-action-button',
  'device-action-button',
  'secret-presence',
])
const CONTAINER_TYPES: ReadonlySet<string> = new Set(['group', 'sub-tabs'])

function parseCondition(raw: unknown): FieldCondition | null {
  if (!isRecord(raw)) return null
  const field = str(raw.field)
  if (field === null) return null
  return {
    field,
    ...('equals' in raw ? { equals: raw.equals } : {}),
    ...('notEquals' in raw ? { notEquals: raw.notEquals } : {}),
    ...(Array.isArray(raw.in) ? { in: raw.in } : {}),
    ...(Array.isArray(raw.notIn) ? { notIn: raw.notIn } : {}),
  }
}

/** The keys that make a select's options depend on something the sheet does not have. */
const DYNAMIC_OPTION_KEYS = ['optionsFrom', 'discoverOptions', 'dependsOn'] as const

/**
 * The choices of a select the sheet can draw whole: every option a `{ value, label }` of text, at
 * least one, and none of them fetched or derived. Anything else is `null`: the field is left out.
 */
function closedChoices(raw: Readonly<Record<string, unknown>>): readonly FieldChoice[] | null {
  if (DYNAMIC_OPTION_KEYS.some((key) => raw[key] !== undefined)) return null
  if (!Array.isArray(raw.options) || raw.options.length === 0) return null
  const choices: FieldChoice[] = []
  for (const option of raw.options) {
    const value = isRecord(option) ? str(option.value) : null
    if (value === null || !isRecord(option)) return null
    choices.push({ value, label: str(option.label) ?? value })
  }
  return choices
}

function drawnKind(
  type: string,
  secret: boolean,
  choices: readonly FieldChoice[] | null,
): DrawnKind | null {
  if (type === 'password' || (secret && (type === 'text' || type === 'textarea'))) return 'secret'
  if (type === 'text') return 'text'
  if (type === 'textarea') return 'multiline'
  if (type === 'number') return 'number'
  if (type === 'boolean') return 'boolean'
  return type === 'select' && choices !== null ? 'select' : null
}

/** A group's own fields, or the fields of every tab of a tabbed group. */
function childrenOf(raw: Readonly<Record<string, unknown>>): readonly unknown[] {
  if (Array.isArray(raw.fields)) return raw.fields
  if (!Array.isArray(raw.tabs)) return []
  return raw.tabs.flatMap((tab: unknown) =>
    isRecord(tab) && Array.isArray(tab.fields) ? tab.fields : [],
  )
}

interface Collected {
  readonly fields: DrawnField[]
  readonly undrawn: UndrawnField[]
}

function collect(raw: unknown, into: Collected): boolean {
  if (!isRecord(raw)) return false
  const type = str(raw.type)
  if (type === null) return false
  if (CONTAINER_TYPES.has(type)) {
    return childrenOf(raw).every((child) => collect(child, into))
  }
  if (INERT_TYPES.has(type)) return true
  const key = str(raw.key)
  if (key === null) return false
  const label = str(raw.label) ?? key
  const required = raw.required === true
  const showWhen = parseCondition(raw.showWhen)
  const choices = type === 'select' ? closedChoices(raw) : null
  const kind = raw.disabled === true ? null : drawnKind(type, raw.secret === true, choices)
  const served = 'value' in raw && raw.value !== undefined ? raw.value : raw.default
  if (kind === null) {
    into.undrawn.push({ key, label, required, served, showWhen })
    return true
  }
  into.fields.push({
    key,
    label,
    kind,
    required,
    placeholder: str(raw.placeholder),
    help: str(raw.description),
    min: num(raw.min),
    max: num(raw.max),
    choices: kind === 'select' && choices !== null ? choices : [],
    served: kind === 'secret' ? undefined : served,
    showWhen,
  })
  return true
}

/** The form, or `null` when the answer is not a form at all. A form with no field is a form. */
export function parseInstanceForm(raw: unknown): InstanceForm | null {
  if (!isRecord(raw) || !Array.isArray(raw.sections)) return null
  const into: Collected = { fields: [], undrawn: [] }
  for (const section of raw.sections) {
    if (!isRecord(section) || !Array.isArray(section.fields)) return null
    if (!section.fields.every((field) => collect(field, into))) return null
  }
  return into
}

function asText(value: unknown): string {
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

/** What each drawn, non-secret field shows before any edit: the stored value, else what the form served. */
export function initialText(form: InstanceForm, stored: StoredValues): TextValues {
  const out: Record<string, string> = {}
  for (const field of form.fields) {
    if (field.kind === 'secret') continue
    const value = field.key in stored ? stored[field.key] : field.served
    out[field.key] = field.kind === 'boolean' ? switchText(value) : asText(value)
  }
  return out
}

/** Whether the hub holds a value for a secret: its view says so. The value itself never arrives. */
export function secretIsSet(stored: StoredValues, key: string): boolean {
  const view = stored[key]
  return isRecord(view) && view.set === true
}

function same(a: unknown, b: unknown): boolean {
  return a === b || String(a) === String(b)
}

function holds(condition: FieldCondition, values: StoredValues): boolean {
  const value = values[condition.field]
  if ('equals' in condition && !same(value, condition.equals)) return false
  if ('notEquals' in condition && same(value, condition.notEquals)) return false
  if (condition.in !== undefined && !condition.in.some((v) => same(value, v))) return false
  if (condition.notIn?.some((v) => same(value, v)) === true) return false
  return true
}

/** Every value a condition may read: what the undrawn inputs hold, then the stored values, then the typed text. */
function conditionValues(form: InstanceForm, stored: StoredValues, text: TextValues): StoredValues {
  const undrawn = Object.fromEntries(form.undrawn.map((f) => [f.key, f.served]))
  return { ...undrawn, ...stored, ...text }
}

/** The fields shown right now: a field whose condition does not hold is not in the form. */
export function visibleFields(
  form: InstanceForm,
  stored: StoredValues,
  text: TextValues,
): readonly DrawnField[] {
  const values = conditionValues(form, stored, text)
  return form.fields.filter((f) => f.showWhen === null || holds(f.showWhen, values))
}

/**
 * The inputs the sheet leaves out, of the ones the form would show. `blocking`: required and with no
 * stored or default value, so a create without them would be refused or made incomplete.
 */
export function leftOut(
  form: InstanceForm,
  stored: StoredValues,
  text: TextValues,
): {
  readonly all: readonly UndrawnField[]
  readonly blocking: readonly UndrawnField[]
} {
  const values = conditionValues(form, stored, text)
  const all = form.undrawn.filter((f) => f.showWhen === null || holds(f.showWhen, values))
  const empty = (f: UndrawnField): boolean => {
    const value = f.key in stored ? stored[f.key] : f.served
    return value === undefined || value === null || value === ''
  }
  return { all, blocking: all.filter((f) => f.required && empty(f)) }
}

/** A message key when a number field's text is not acceptable, `null` when it is. */
export type NumberProblem = 'notANumber' | 'tooSmall' | 'tooLarge'

export function numberProblem(field: DrawnField, text: string): NumberProblem | null {
  const value = Number(text.trim().replace(',', '.'))
  if (text.trim() === '' || !Number.isFinite(value)) return 'notANumber'
  if (field.min !== null && value < field.min) return 'tooSmall'
  return field.max !== null && value > field.max ? 'tooLarge' : null
}

/** A message key when a switch's or a choice's text is not one it can hold, `null` when it is. */
export type ChoiceProblem = 'notABoolean' | 'notAChoice'

/**
 * A host that knows the `boolean` and `select` kinds can only produce an acceptable text; a host
 * that draws them as free text cannot be trusted to. An empty text is "nothing chosen", not a problem.
 */
export function choiceProblem(field: DrawnField, text: string): ChoiceProblem | null {
  if (text === '') return null
  if (field.kind === 'boolean') {
    return text === BOOLEAN_ON || text === BOOLEAN_OFF ? null : 'notABoolean'
  }
  if (field.kind !== 'select') return null
  return field.choices.some((choice) => choice.value === text) ? null : 'notAChoice'
}

function wireValue(field: DrawnField, text: string): unknown {
  if (field.kind === 'boolean') return text === BOOLEAN_ON
  if (field.kind !== 'number') return text
  return text.trim() === '' ? null : Number(text.trim().replace(',', '.'))
}

function secretValue(edit: SecretEdit | undefined): unknown {
  if (edit === undefined || edit.kind === 'keep') return undefined
  return edit.kind === 'clear' ? SECRET_CLEAR : edit.value
}

export interface FormDraft {
  readonly form: InstanceForm
  readonly stored: StoredValues
  readonly text: TextValues
  readonly secrets: SecretEdits
}

/**
 * What a create sends: every shown field that holds something, defaults included, because what the
 * sheet showed is what the operator agreed to. An empty field is not sent; the provider's own default
 * applies.
 */
export function createValues(draft: FormDraft): Readonly<Record<string, unknown>> {
  const out: Record<string, unknown> = {}
  for (const field of visibleFields(draft.form, draft.stored, draft.text)) {
    if (field.kind === 'secret') {
      const edit = draft.secrets[field.key]
      if (edit?.kind === 'set' && edit.value !== '') out[field.key] = edit.value
      continue
    }
    const text = draft.text[field.key] ?? ''
    if (text.trim() !== '') out[field.key] = wireValue(field, text)
  }
  return out
}

/**
 * What an edit sends: only the fields whose text differs from what was shown, and the secrets that
 * were replaced or cleared. A choice emptied back to its placeholder is sent as the empty text, as the
 * web form sends it; an emptied number is `null`. A field the sheet does not draw is never in the patch, so it keeps what
 * the hub holds.
 */
export function editPatch(draft: FormDraft): Readonly<Record<string, unknown>> {
  const before = initialText(draft.form, draft.stored)
  const out: Record<string, unknown> = {}
  for (const field of visibleFields(draft.form, draft.stored, draft.text)) {
    if (field.kind === 'secret') {
      const value = secretValue(draft.secrets[field.key])
      if (value !== undefined && value !== '') out[field.key] = value
      continue
    }
    const text = draft.text[field.key] ?? ''
    if (text === (before[field.key] ?? '')) continue
    // A switch has no "unset": an emptied one sends nothing, so the hub keeps what it holds.
    if (field.kind === 'boolean' && text === '') continue
    out[field.key] = wireValue(field, text)
  }
  return out
}
